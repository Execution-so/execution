import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TrendingUp, Loader2 } from "lucide-react";
import { tokens } from "@/lib/design-tokens";

interface TrendDataPoint {
  name: string;
  value: number;
  target: number;
}

interface MomentumTrendCardProps {
  data: TrendDataPoint[];
  isLoading?: boolean;
  scopeLabel?: string;
}

export function MomentumTrendCard({ data, isLoading, scopeLabel }: MomentumTrendCardProps) {
  const hasData = data.length > 0;

  return (
    <div className="bg-card border border-border rounded-2xl p-6 h-full flex flex-col relative overflow-hidden">
      <div className="flex items-center justify-between mb-6 z-10">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-(--steady-tint) flex items-center justify-center text-(--steady)">
            <TrendingUp size={16} />
          </div>
          <div>
            <h3 className="font-medium text-foreground">Momentum Trends</h3>
            {scopeLabel && <p className="text-xs text-muted-foreground">{scopeLabel}</p>}
          </div>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-3 h-1 rounded-full" style={{ backgroundColor: tokens.accent.violet }}></span>
            <span className="text-muted-foreground">Velocity</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-1 rounded-full border border-dashed border-border" style={{ backgroundColor: tokens.status.successLight }}></span>
            <span className="text-muted-foreground">Target</span>
          </div>
        </div>
      </div>

      <div className="flex-1 w-full min-h-[200px] z-10">
        {isLoading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 size={32} className="animate-spin text-primary" />
          </div>
        ) : !hasData ? (
          <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
            No velocity data yet. Check-ins and activity will generate trend data.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data}>
              <defs>
                <linearGradient id="velocityGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={tokens.accent.violet} stopOpacity={0.3}/>
                  <stop offset="95%" stopColor={tokens.accent.violet} stopOpacity={0}/>
                </linearGradient>
              </defs>
              <XAxis
                dataKey="name"
                stroke={tokens.fg[4]}
                fontSize={12}
                tickLine={false}
                axisLine={false}
                dy={10}
              />
              <YAxis
                stroke={tokens.fg[4]}
                fontSize={12}
                tickLine={false}
                axisLine={false}
                domain={[0, 100]}
                tickCount={4}
              />
              <Tooltip
                contentStyle={{ backgroundColor: tokens.bg.surface, border: `1px solid ${tokens.border.default}`, borderRadius: '8px' }}
                itemStyle={{ color: tokens.fg[1] }}
              />
              <Line
                type="monotone"
                dataKey="target"
                stroke={tokens.status.successLight}
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke={tokens.accent.violet}
                strokeWidth={3}
                dot={{ r: 4, fill: tokens.bg.surface, strokeWidth: 2 }}
                activeDot={{ r: 6, fill: tokens.accent.violet }}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Gradient underlay for chart area */}
      <div className="absolute bottom-0 left-0 right-0 h-32 bg-gradient-to-t from-primary/5 to-transparent pointer-events-none" />
    </div>
  );
}
