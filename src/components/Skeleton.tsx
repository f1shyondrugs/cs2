interface SkeletonBlockProps {
  className?: string;
  style?: React.CSSProperties;
}

export function SkeletonBlock({ className = "", style }: SkeletonBlockProps) {
  return <span className={`skeleton ${className}`.trim()} style={style} aria-hidden />;
}

export function CombinerTableSkeleton({ rows = 10 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i} className="skeleton-row">
          <td>
            <div className="finder-contract-cell skeleton-contract-cell">
              <SkeletonBlock className="skeleton-line skeleton-line-title" />
              <SkeletonBlock className="skeleton-line skeleton-line-pills" />
              <SkeletonBlock className="skeleton-line skeleton-line-sub" />
            </div>
          </td>
          <td>
            <SkeletonBlock className="skeleton-line skeleton-line-num" />
          </td>
          <td>
            <SkeletonBlock className="skeleton-line skeleton-line-num" />
          </td>
          <td>
            <SkeletonBlock className="skeleton-line skeleton-line-num" />
          </td>
          <td>
            <SkeletonBlock className="skeleton-line skeleton-line-num" />
          </td>
          <td>
            <SkeletonBlock className="skeleton-line skeleton-line-num" />
          </td>
          <td className="finder-actions-cell">
            <div className="finder-actions-inner">
              <SkeletonBlock className="skeleton-btn skeleton-btn-icon" />
              <SkeletonBlock className="skeleton-btn" />
            </div>
          </td>
        </tr>
      ))}
    </>
  );
}

export function CalculatorResultsSkeleton() {
  return (
    <div className="calculator-skeleton" aria-busy aria-label="Loading contract">
      <div className="stats-row stats-row-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="stat-card skeleton-stat-card">
            <SkeletonBlock className="skeleton-line skeleton-stat-label" />
            <SkeletonBlock className="skeleton-line skeleton-stat-value" />
          </div>
        ))}
      </div>
      <SkeletonBlock className="skeleton-line skeleton-section-title" />
      <div className="skeleton-collection-bars">
        {Array.from({ length: 3 }, (_, i) => (
          <SkeletonBlock key={i} className="skeleton-bar" />
        ))}
      </div>
      <SkeletonBlock className="skeleton-line skeleton-section-title" />
      <div className="outcomes-list">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="outcome-row skeleton-outcome-row">
            <SkeletonBlock className="skeleton-outcome-img" />
            <div className="details skeleton-outcome-details">
              <SkeletonBlock className="skeleton-line skeleton-outcome-name" />
              <SkeletonBlock className="skeleton-line skeleton-outcome-sub" />
            </div>
            <SkeletonBlock className="skeleton-line skeleton-prob" />
            <SkeletonBlock className="skeleton-line skeleton-price" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CalculatorSlotsSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="inputs-grid inputs-grid-spaced calculator-slots-skeleton" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="input-slot skeleton-slot">
          <SkeletonBlock className="skeleton-slot-inner" />
        </div>
      ))}
    </div>
  );
}
