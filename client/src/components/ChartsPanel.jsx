import { Cell, Pie, PieChart, Tooltip } from 'recharts';
import { reasonColors } from '../utils/reasons.js';

const SIZE = 84;
const EMPTY_RING = '#E1E6EE';

const percent = (count, total) => (total ? Math.round((count / total) * 1000) / 10 : 0);

function SliceTooltip({ active, payload, total }) {
  if (!active || !payload?.length) return null;
  const { name, value } = payload[0].payload;
  return (
    <div className="chart-tooltip" dir="rtl">
      <b>{name}</b>: {value.toLocaleString('he-IL')} ({percent(value, total)}%)
    </div>
  );
}

/** Ring with a number in the middle. slices = [{ name, value, color }] */
function Donut({ slices, centerValue, centerLabel, total, interactive }) {
  const hasData = slices.some((s) => s.value > 0);
  const data = hasData ? slices : [{ name: '', value: 1, color: EMPTY_RING }];
  return (
    <div className="donut" style={{ width: SIZE, height: SIZE }}>
      <PieChart width={SIZE} height={SIZE}>
        <Pie
          data={data}
          dataKey="value"
          nameKey="name"
          innerRadius={SIZE / 2 - 11}
          outerRadius={SIZE / 2 - 1}
          startAngle={90}
          endAngle={-270}
          paddingAngle={hasData && slices.filter((s) => s.value > 0).length > 1 ? 1.5 : 0}
          stroke="none"
          isAnimationActive={false}
        >
          {data.map((s, i) => (
            <Cell key={i} fill={s.color} />
          ))}
        </Pie>
        {interactive && hasData && (
          <Tooltip
            content={<SliceTooltip total={total} />}
            allowEscapeViewBox={{ x: true, y: true }}
            wrapperStyle={{ zIndex: 5 }}
          />
        )}
      </PieChart>
      <div className="donut-center" aria-hidden="true">
        <span className="donut-num">{centerValue.toLocaleString('he-IL')}</span>
        <span className="donut-lbl">{centerLabel}</span>
      </div>
    </div>
  );
}

/**
 * All charts in one panel: the general ring (split by reason) and one full ring per reason.
 * stats = { total, byReason: [{ reasonId, description, count }] } over all filtered complaints.
 */
export function ChartsPanel({ stats, loading }) {
  const total = stats?.total ?? 0;
  const reasons = stats?.byReason ?? [];
  const slices = reasons.map((r) => ({ name: r.description, value: r.count, color: reasonColors(r.reasonId).color }));

  return (
    <section className={`card charts${loading ? ' is-loading' : ''}`} aria-label="סטטיסטיקת תלונות">
      <div className="chart-item">
        <Donut slices={slices} centerValue={total} centerLabel="סה״כ" total={total} interactive />
        <div className="chart-meta">
          <h2 className="chart-title">כל התלונות</h2>
          <ul className="legend">
            {reasons.map((r) => (
              <li key={r.reasonId}>
                <span className="legend-name">
                  <i style={{ background: reasonColors(r.reasonId).color }} aria-hidden="true" />
                  {r.description}
                </span>
                <b>
                  {r.count.toLocaleString('he-IL')} · {percent(r.count, total)}%
                </b>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {reasons.map((r) => (
        <div className="chart-item" key={r.reasonId}>
          <Donut
            // The whole ring in the reason's color, whatever the count
            slices={[{ name: r.description, value: 1, color: reasonColors(r.reasonId).color }]}
            centerValue={r.count}
            centerLabel="תלונות"
            total={total}
          />
          <div className="chart-meta">
            <h2 className="chart-title">
              <i className="dot" style={{ background: reasonColors(r.reasonId).color }} aria-hidden="true" />
              {r.description}
            </h2>
            <span className="chart-pct">{percent(r.count, total)}% מהתלונות</span>
          </div>
        </div>
      ))}
    </section>
  );
}
