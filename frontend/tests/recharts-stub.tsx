/** Lightweight stand-ins for Recharts (jsdom cannot measure layout). EXPLICIT exports on purpose: a catch-all Proxy also answers
 *  `then`, which makes the module look like a never-resolving promise and hangs the test run. Kept free of app imports to avoid import cycles. */
import type { ReactNode } from 'react';

const Box = ({ children }: { children?: ReactNode }) => <div data-testid="chart-stub">{children}</div>;
const Nothing = () => null;

export const Area = Nothing;
export const AreaChart = Box;
export const Bar = Nothing;
export const BarChart = Box;
export const CartesianGrid = Nothing;
export const Cell = Nothing;
export const ComposedChart = Box;
export const Legend = Nothing;
export const Line = Nothing;
export const LineChart = Box;
export const Pie = Nothing;
export const PieChart = Box;
export const ResponsiveContainer = Box;
export const Tooltip = Nothing;
export const XAxis = Nothing;
export const YAxis = Nothing;
