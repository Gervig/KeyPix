import { describeOp, type StagedOp } from "./stagedChanges";

type Props = {
  ops: StagedOp[];
  /** How many later changes would be reverted together with each op (id -> count). */
  dependents: Record<number, number>;
  onRevert: (id: number) => void;
  onHover: (op: StagedOp | null) => void;
};

/** List of the staged (unsaved) changes; each one can be reverted individually. */
export function StagedChanges({ ops, dependents, onRevert, onHover }: Props) {
  if (!ops.length) return null;
  return (
    <section className="staged-changes" aria-label="Staged changes">
      <h3>Staged changes <span>{ops.length}</span></h3>
      <ol>
        {ops.map((op, index) => {
          const extra = dependents[op.id] ?? 0;
          return (
            <li key={op.id} onMouseEnter={() => onHover(op)} onMouseLeave={() => onHover(null)}>
              <span className="staged-index">{index + 1}</span>
              <span className="staged-text">{describeOp(op)}</span>
              {extra > 0 && <span className="staged-dep" title="Later changes build on this one">+{extra} dependent</span>}
              <button
                type="button"
                onClick={() => onRevert(op.id)}
                title={extra > 0 ? `Reverts this change and ${extra} later change${extra === 1 ? "" : "s"} that depend on it` : "Revert this change"}
              >
                Revert
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
