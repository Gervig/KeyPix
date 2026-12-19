import { useEffect, useRef } from "react";
import { slotRef, tierHue, tierOf } from "./boardLayout";
import type { StagedOp } from "./stagedChanges";

type Props = {
  ops: StagedOp[];
  size: number;
  /** How many later changes would be reverted together with each op (id -> count). */
  dependents: Record<number, number>;
  onRevert: (id: number) => void;
  onHover: (op: StagedOp | null) => void;
};

function Tier({ row, col, size }: { row: number; col: number; size: number }) {
  const tier = tierOf(row, col, size);
  return <b className="staged-tier" style={{ color: `hsl(${tierHue(tier, size)} 85% 65%)` }}>T{tier}</b>;
}

/** The staged (unsaved) changes, oldest at the top, newest at the bottom. Each one can be reverted individually. */
export function StagedChanges({ ops, size, dependents, onRevert, onHover }: Props) {
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight; // keep the newest change in view
  }, [ops.length]);

  if (!ops.length) return null;
  return (
    <section className="staged-changes" aria-label="Staged changes">
      <h3>Staged changes <span>{ops.length}</span></h3>
      <div className="staged-head" aria-hidden="true">
        <span>#</span><span>Card</span><span>Action</span><span />
      </div>
      <div className="staged-list" ref={listRef} role="list">
        {ops.map((op, index) => {
          const extra = dependents[op.id] ?? 0;
          return (
            <div className="staged-row" role="listitem" key={op.id} onMouseEnter={() => onHover(op)} onMouseLeave={() => onHover(null)}>
              <span className="staged-index">{index + 1}</span>
              <span className="staged-card">
                <span className="staged-name" title={op.card}>{op.card}</span>
                {op.from ? <Tier row={op.from.row} col={op.from.col} size={size} /> : <b className="staged-tier staged-todo">TODO</b>}
              </span>
              <span className="staged-action">
                {op.to ? (
                  <>
                    {op.from ? (op.occupant ? "⇄" : "→") : "from TODO →"}{" "}
                    {op.occupant && <><span className="staged-name" title={op.occupant}>{op.occupant}</span> at </>}
                    {slotRef(op.to.row, op.to.col)} (<Tier row={op.to.row} col={op.to.col} size={size} />)
                  </>
                ) : "→ TODO"}
                {extra > 0 && <span className="staged-dep" title="Later changes build on this one">+{extra} dependent</span>}
              </span>
              <button
                type="button"
                onClick={() => onRevert(op.id)}
                title={extra > 0 ? `Reverts this change and ${extra} later change${extra === 1 ? "" : "s"} that depend on it` : "Revert this change"}
              >
                Revert
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
