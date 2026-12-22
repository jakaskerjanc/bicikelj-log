import gzip
import json
from datetime import date, datetime, timezone

import bicikelj_log.backfill_history as backfill
import bicikelj_log.history as history
from bicikelj_log.storage import BlobStore, PublicStore, public_blob_path
from tests.conftest import status_line

DAY = date(2026, 9, 21)


def ts(iso: str) -> int:
    return int(datetime.fromisoformat(iso).timestamp())


def lines(*rows: str) -> bytes:
    return ("\n".join(rows) + "\n").encode()


class FakeRaw:
    def __init__(self, files: dict[date, bytes]):
        self.files, self.requested = files, []

    def read_status(self, day):
        self.requested.append(day)
        return self.files.get(day)


class FakePublic:
    def __init__(self):
        self.published = {}

    def publish_json(self, name, doc):
        self.published[name] = doc

    def history_days(self):
        return sorted(date.fromisoformat(n.removeprefix("history/")) for n in self.published if n != "history/index")


def test_day_document_takes_the_local_day_from_both_utc_files():
    before = lines(
        status_line(ts("2026-09-20T21:55:00+00:00"), bikes=1),  # 23:55 local on the 20th
        status_line(ts("2026-09-20T22:00:00+00:00"), bikes=2),  # local midnight
    )
    same = lines(
        status_line(ts("2026-09-21T21:55:00+00:00"), bikes=3),
        status_line(ts("2026-09-21T22:00:00+00:00"), bikes=4),  # the 22nd already
    )
    doc = history.day_document(DAY, [before, same])
    assert doc["date"] == "2026-09-21"
    assert doc["ts"] == [ts("2026-09-20T22:00:00+00:00"), ts("2026-09-21T21:55:00+00:00")]
    assert doc["stations"] == {"1": {"bikes": [2, 3], "docks": [15, 15]}}


def test_day_document_marks_unusable_and_missing_readings_as_null():
    t1, t2 = ts("2026-09-21T06:00:00+00:00"), ts("2026-09-21T06:05:00+00:00")
    doc = history.day_document(DAY, [lines(
        status_line(t2, sid="1", bikes=0, docks=0),  # dead sensor
        status_line(t2, sid="2", renting=False),
        status_line(t1, sid="1", bikes=0, docks=20),
        status_line(t1, sid="2", bikes=7),
        status_line(t1, sid="2", bikes=7),  # repeated poll of an unchanged feed
        "not json",
    )])
    assert doc["ts"] == [t1, t2]
    assert doc["stations"]["1"] == {"bikes": [0, None], "docks": [20, None]}
    assert doc["stations"]["2"] == {"bikes": [7, None], "docks": [15, None]}


def test_day_document_without_usable_data_is_none():
    assert history.day_document(DAY, []) is None
    assert history.day_document(DAY, [lines(status_line(ts("2026-09-21T06:00:00+00:00"), installed=False))]) is None


def test_publish_days_reads_each_raw_file_once_and_skips_empty_days():
    raw = FakeRaw({DAY: lines(status_line(ts("2026-09-21T06:00:00+00:00")))})
    public = FakePublic()
    days = [date(2026, 9, 21), date(2026, 9, 22), date(2026, 9, 23)]
    assert history.publish_days(raw, public, days) == [DAY]
    assert raw.requested == [date(2026, 9, 20), *days]
    assert list(public.published) == ["history/2026-09-21"]


def test_publish_yesterday_uses_the_local_date_and_writes_the_index(capsys):
    raw = FakeRaw({DAY: lines(status_line(ts("2026-09-21T06:00:00+00:00")))})
    public = FakePublic()
    now = datetime(2026, 9, 21, 23, 30, tzinfo=timezone.utc)  # 01:30 local on the 22nd
    assert history.publish_yesterday(raw, public, now=now) == 0
    assert public.published["history/index"] == {"days": ["2026-09-21"]}
    assert json.loads(capsys.readouterr().out)["history_day"] == "2026-09-21"


def test_publish_yesterday_fails_without_data(capsys):
    public = FakePublic()
    assert history.publish_yesterday(FakeRaw({}), public, now=datetime(2026, 9, 22, 1, 30, tzinfo=timezone.utc)) == 1
    assert public.published == {}
    assert json.loads(capsys.readouterr().out)["ok"] is False


def test_days_to_build_skips_today_and_published_days():
    raw_days = [date(2026, 9, 20), date(2026, 9, 21)]
    kw = {"today": date(2026, 9, 22)}
    assert backfill.days_to_build(raw_days, [], **kw) == [date(2026, 9, 20), date(2026, 9, 21)]
    assert backfill.days_to_build(raw_days, [date(2026, 9, 20)], **kw) == [date(2026, 9, 21)]
    assert backfill.days_to_build(raw_days, [date(2026, 9, 20)], overwrite=True, **kw) == raw_days
    assert backfill.days_to_build(raw_days, [], start=date(2026, 9, 21), **kw) == [date(2026, 9, 21)]
    assert backfill.days_to_build(raw_days, [], end=date(2026, 9, 20), **kw) == [date(2026, 9, 20)]


def test_backfill_end_to_end_on_azurite(azurite_container, public_container, monkeypatch, capsys):
    raw, public = BlobStore(azurite_container), PublicStore(public_container)
    raw.append_status(DAY, lines(status_line(ts("2026-09-21T06:00:00+00:00"), bikes=4)))
    monkeypatch.setattr(backfill.Config, "from_env", classmethod(lambda cls: None))
    monkeypatch.setattr(backfill.BlobStore, "from_config", classmethod(lambda cls, config, create: raw))
    monkeypatch.setattr(backfill.PublicStore, "from_config", classmethod(lambda cls, config: public))

    assert raw.status_days() == [DAY]
    assert backfill.main([]) == 0
    assert public.history_days() == [DAY]
    blob = public_container.get_blob_client(public_blob_path("history/index")).download_blob(decompress=False)
    assert json.loads(gzip.decompress(blob.readall())) == {"days": ["2026-09-21"]}
    capsys.readouterr()
    assert backfill.main([]) == 0
    out = capsys.readouterr().out
    assert "published" not in out and "2026-09-21" not in out
