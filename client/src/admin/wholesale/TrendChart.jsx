import { useEffect, useRef, useState } from "react";

const MARGIN = { top: 22, right: 8, bottom: 26, left: 52 };
const MAX_BAR_WIDTH = 24;
const MIN_LABEL_SPACING = 46;

function niceTicks(maxValue, targetCount = 4) {
  if (!(maxValue > 0)) {
    return [0, 1];
  }

  const rawStep = maxValue / targetCount;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= rawStep);
  const ticks = [];

  for (let tick = 0; tick < maxValue + step * 0.001; tick += step) {
    ticks.push(tick);
  }

  if (ticks[ticks.length - 1] < maxValue) {
    ticks.push(ticks[ticks.length - 1] + step);
  }

  return ticks;
}

// Column with a 4px rounded data-end and a square baseline.
function columnPath(x, y, width, height) {
  const radius = Math.min(4, height, width / 2);
  return [
    `M${x},${y + height}`,
    `V${y + radius}`,
    `Q${x},${y} ${x + radius},${y}`,
    `H${x + width - radius}`,
    `Q${x + width},${y} ${x + width},${y + radius}`,
    `V${y + height}`,
    "Z"
  ].join(" ");
}

/**
 * Single-series column chart.
 * data: [{ key, label, value, tooltipTitle, tooltipRows: [[label, value]] }]
 */
export default function BulkTrendChart({ data, title, formatValue, formatAxis, height = 240 }) {
  const containerRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState(null);

  useEffect(() => {
    const element = containerRef.current;

    if (!element) {
      return undefined;
    }

    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const count = data.length;
  const maxValue = Math.max(0, ...data.map((point) => point.value));
  const ticks = niceTicks(maxValue);
  const yMax = ticks[ticks.length - 1] || 1;
  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const band = count ? innerWidth / count : 0;
  const barWidth = Math.max(2, Math.min(MAX_BAR_WIDTH, band * 0.62));
  const yFor = (value) => MARGIN.top + innerHeight - (value / yMax) * innerHeight;
  const xCenter = (index) => MARGIN.left + band * index + band / 2;
  const labelStep = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(innerWidth / MIN_LABEL_SPACING))));
  const peakIndex = maxValue > 0 ? data.findIndex((point) => point.value === maxValue) : -1;
  const activePoint = activeIndex != null ? data[activeIndex] : null;

  function handleKeyDown(event) {
    if (!count) {
      return;
    }

    const moves = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };

    if (!(event.key in moves)) {
      return;
    }

    event.preventDefault();
    setActiveIndex((current) => {
      const base = current ?? count - 1;
      return Math.min(count - 1, Math.max(0, base + moves[event.key]));
    });
  }

  const summary = `${title}. ${count} periods. Peak ${peakIndex >= 0 ? `${formatValue(maxValue)} in ${data[peakIndex].label}` : "none"}. Use arrow keys to read each period.`;

  return (
    <div className="bulk-chart" ref={containerRef}>
      <div
        className="bulk-chart-canvas"
        tabIndex={0}
        role="group"
        aria-label={summary}
        onKeyDown={handleKeyDown}
        onFocus={() => setActiveIndex((current) => current ?? count - 1)}
        onBlur={() => setActiveIndex(null)}
        onPointerLeave={() => setActiveIndex(null)}
      >
        {width > 0 ? (
          <svg width={width} height={height} aria-hidden="true">
            {ticks.map((tick) => (
              <g key={tick}>
                <line className="bulk-chart-grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={yFor(tick)} y2={yFor(tick)} />
                <text className="bulk-chart-axis" x={MARGIN.left - 8} y={yFor(tick)} dy="0.32em" textAnchor="end">
                  {formatAxis(tick)}
                </text>
              </g>
            ))}

            {data.map((point, index) => {
              const barHeight = (point.value / yMax) * innerHeight;
              const x = xCenter(index) - barWidth / 2;
              const showLabel = (count - 1 - index) % labelStep === 0;
              const isDimmed = activeIndex != null && activeIndex !== index;

              return (
                <g key={point.key}>
                  {barHeight > 0 ? (
                    <path
                      className={`bulk-chart-bar ${isDimmed ? "is-dimmed" : ""}`}
                      d={columnPath(x, yFor(point.value), barWidth, barHeight)}
                    />
                  ) : null}

                  {showLabel ? (
                    <text className="bulk-chart-axis" x={xCenter(index)} y={height - 8} textAnchor="middle">
                      {point.label}
                    </text>
                  ) : null}

                  {/* Hit target: the whole band, taller and wider than the mark. */}
                  <rect
                    className="bulk-chart-hit"
                    x={MARGIN.left + band * index}
                    y={MARGIN.top}
                    width={band}
                    height={innerHeight}
                    onPointerEnter={() => setActiveIndex(index)}
                    onPointerDown={() => setActiveIndex(index)}
                  />
                </g>
              );
            })}

            {peakIndex >= 0 && activeIndex == null ? (
              <text
                className="bulk-chart-value"
                x={Math.min(Math.max(xCenter(peakIndex), MARGIN.left + 24), width - MARGIN.right - 24)}
                y={yFor(maxValue) - 7}
                textAnchor="middle"
              >
                {formatAxis(maxValue)}
              </text>
            ) : null}
          </svg>
        ) : (
          <div style={{ height }} />
        )}

        {activePoint ? (
          <div
            className="bulk-chart-tooltip"
            role="status"
            style={{
              left: Math.min(Math.max(xCenter(activeIndex), 80), Math.max(80, width - 80)),
              top: Math.max(4, yFor(activePoint.value) - 12)
            }}
          >
            <strong>{formatValue(activePoint.value)}</strong>
            <span className="bulk-chart-tooltip-title">{activePoint.tooltipTitle || activePoint.label}</span>
            {(activePoint.tooltipRows || []).map(([label, value]) => (
              <span key={label} className="bulk-chart-tooltip-row">
                <span>{label}</span>
                <span>{value}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
