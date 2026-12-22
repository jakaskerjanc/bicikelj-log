import json
import os
import re
import uuid
from dataclasses import asdict
from datetime import date, datetime

import pytest

from bicikelj_log.models import StatusRow

AZURITE_CONN = (
    "DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;"
    "AccountKey=Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/"
    "K1SZFPTOtr/KBHBeksoGMGw==;"
    "BlobEndpoint=http://127.0.0.1:10000/devstoreaccount1;"
)


def status_line(ts: int, sid="1", bikes=5, docks=15, installed=True, renting=True) -> str:
    """One raw status JSONL line, as the poller writes it."""
    row = StatusRow(ts=ts, station_id=sid, bikes=bikes, docks=docks, bikes_disabled=0,
                    docks_disabled=0, is_installed=installed, is_renting=renting,
                    is_returning=True, last_reported=None)
    return json.dumps(asdict(row))


@pytest.fixture
def azurite_container():
    from azure.storage.blob import ContainerClient
    from azure.core.exceptions import AzureError

    name = "test-" + uuid.uuid4().hex[:12]
    try:
        cc = ContainerClient.from_connection_string(AZURITE_CONN, name)
        cc.create_container()
    except AzureError as e:
        if os.environ.get("REQUIRE_AZURITE"):
            pytest.fail(f"Azurite required but unavailable: {e}")
        pytest.skip(f"Azurite not available: {e}")
    try:
        yield cc
    finally:
        cc.delete_container()


@pytest.fixture
def public_container(azurite_container):
    """A second container in the same Azurite account, like local dev.

    Depends on azurite_container so the skip/REQUIRE_AZURITE handling applies once.
    """
    from azure.storage.blob import ContainerClient

    cc = ContainerClient.from_connection_string(AZURITE_CONN, "pub-" + uuid.uuid4().hex[:12])
    cc.create_container()
    try:
        yield cc
    finally:
        cc.delete_container()


def ts(iso): return int(datetime.fromisoformat(iso).timestamp())

def day_doc(bikes, *, docks=None, start="2026-09-21T08:00:00+02:00", gap=300, day="2026-09-21"):
    docks = docks or [None if b is None else 20 - b for b in bikes]
    t0 = ts(start)
    return {"date": day, "ts": [t0 + i * gap for i in range(len(bikes))],
            "stations": {"1": {"bikes": bikes, "docks": docks}}}


class FakePublic:
    def __init__(self, history=(), docs=()):
        docs = list(docs) or [day_doc([5, 4], day=d, start=f"{d}T08:00:00+02:00") for d in history]
        self.docs = {f"history/{d['date']}": d for d in docs}
        self.order = []

    def publish_json(self, name, doc):
        self.docs[name] = doc
        self.order.append(name)

    def read_json(self, name):
        return self.docs.get(name)

    def history_days(self):
        return sorted(date.fromisoformat(n.removeprefix("history/")) for n in self.docs if n.startswith("history/"))

    def published_months(self, prefix):
        names = (n.removeprefix(prefix) for n in self.docs if n.startswith(prefix))
        return sorted(n for n in names if re.fullmatch(r"\d{4}-\d{2}", n))
