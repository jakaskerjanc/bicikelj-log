import { useId, type ReactNode } from 'react';

/** A card of the page, named by its heading. `plain` sets reference text apart from the figures. */
export function Section({ title, plain, children }: { title: string; plain?: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section className={plain ? 'a-card a-plain' : 'a-card'} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}
