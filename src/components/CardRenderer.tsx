import { marked } from "marked";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import { CARD_SIZES, CARD_THEMES, type ComponentDef, type ComponentStyle } from "../types";

/** gm-img:// 引用转为可访问 URL */
function resolveImg(raw: unknown): string {
  if (typeof raw !== "string") return raw == null ? "" : String(raw);
  return raw.replace(/gm-img:\/\/([A-Za-z0-9][A-Za-z0-9.-]*)/g, (_, p1) =>
    convertFileSrc(p1, "gm-img"),
  );
}

function styleToCss(style?: ComponentStyle): React.CSSProperties {
  return {
    color: style?.color || undefined,
    fontSize: style?.fontSize || undefined,
  };
}

function MdHtml(md: string): { __html: string } {
  return { __html: marked.parse(md, { async: false }) as string };
}

/** 时钟盘：圆分 segments 份的扇形轨道，value 为已填充份数；onClick(i) 可点选 */
export function ClockFace({
  segments,
  value,
  accent,
  muted,
  size = 72,
  onClick,
}: {
  segments: number;
  value: number;
  accent: string;
  muted: string;
  size?: number;
  onClick?: (index: number) => void;
}) {
  const n = Math.max(2, Math.min(24, segments));
  const v = Math.max(0, Math.min(n, value));
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 2;
  const paths = [];
  for (let i = 0; i < n; i++) {
    const a0 = (i * 360) / n - 90;
    const a1 = ((i + 1) * 360) / n - 90;
    const rad = (a: number) => [
      cx + r * Math.cos((a * Math.PI) / 180),
      cy + r * Math.sin((a * Math.PI) / 180),
    ];
    const [x1, y1] = rad(a0);
    const [x2, y2] = rad(a1);
    const large = a1 - a0 > 180 ? 1 : 0;
    const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
    paths.push(
      <path
        key={i}
        d={d}
        fill={i < v ? accent : "transparent"}
        stroke={muted}
        strokeWidth={1}
        className={onClick ? "cursor-pointer transition-opacity hover:opacity-70" : ""}
        onClick={onClick ? () => onClick(i) : undefined}
      />,
    );
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {paths}
    </svg>
  );
}

/** 数值形状轨道：圆圈/三角/方块，filled 个填充；onClick 提供则可点击（i 从 0 起） */
export function GlyphTrack({
  count,
  filled,
  shape,
  accent,
  onClick,
  size = 16,
}: {
  count: number;
  filled: number;
  shape: "circle" | "triangle" | "square";
  accent: string;
  onClick?: (index: number) => void;
  size?: number;
}) {
  const shapeCss: React.CSSProperties =
    shape === "circle"
      ? { borderRadius: "9999px" }
      : shape === "square"
        ? { borderRadius: "2px" }
        : { clipPath: "polygon(50% 0%, 0% 100%, 100% 100%)" };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {Array.from({ length: Math.max(0, count) }).map((_, i) => {
        const on = i < filled;
        return (
          <div
            key={i}
            className={onClick ? "cursor-pointer transition-transform hover:scale-110" : ""}
            style={{
              width: size,
              height: size,
              background: on ? accent : "transparent",
              border: `1.5px solid ${accent}`,
              ...shapeCss,
            }}
            onClick={onClick ? () => onClick(i) : undefined}
            title={onClick ? `设为 ${i + 1}` : undefined}
          />
        );
      })}
    </div>
  );
}

/**
 * 卡片渲染器（view 模式）：模板组件 + 数据 → 卡片。
 * 供卡片节点预览与表格卡片墙复用。
 */
/** 3D 倾斜 + 烫金光泽包裹层（自持 refs，可在正反两面各自实例化） */
function TiltBody({ width, children }: { width: number; children: React.ReactNode }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const foilRef = useRef<HTMLDivElement>(null);

  const handleMouseMove = (e: React.MouseEvent) => {
    const card = cardRef.current;
    const foil = foilRef.current;
    if (!card || !foil) return;
    const r = card.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    const rx = (0.5 - py) * 14;
    const ry = (px - 0.5) * 14;
    card.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
    card.style.filter = `brightness(${(1.08 - 0.12 * py).toFixed(3)})`;
    foil.style.opacity = "1";
    foil.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    foil.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
  };

  const handleMouseLeave = () => {
    const card = cardRef.current;
    const foil = foilRef.current;
    if (card) {
      card.style.transform = "";
      card.style.filter = "";
    }
    if (foil) foil.style.opacity = "0";
  };

  return (
    <div className="card-3d-scene" style={{ width }}>
      <div ref={cardRef} className="card-3d relative" onMouseMove={handleMouseMove} onMouseLeave={handleMouseLeave}>
        {children}
        {/* 烫金光泽层：跟随光标的金色泛光 + 斜向扫过条纹 */}
        <div ref={foilRef} className="card-foil" />
      </div>
    </div>
  );
}

export default function CardRenderer({
  components,
  backComponents,
  flippable,
  data,
  theme,
  size,
  autoHeight,
  onBump,
  onBind,
  flat,
}: {
  components: ComponentDef[];
  data: Record<string, unknown>;
  theme: keyof typeof CARD_THEMES;
  size: keyof typeof CARD_SIZES;
  autoHeight?: boolean;
  /** 数字字段 ±1 快捷操作（跑团面板用；不传则不显示按钮） */
  onBump?: (compId: string, delta: number) => void;
  /** 字段绑定变量入口（跑团面板用；不传则不显示按钮） */
  onBind?: (compId: string) => void;
  /** 平面模式：关闭 3D 倾斜与烫金（白板交互优先） */
  flat?: boolean;
  /** 卡片背面组件（提供后显示翻面按钮） */
  backComponents?: ComponentDef[];
  /** 是否允许翻面 */
  flippable?: boolean;
}) {
  const t = CARD_THEMES[theme];
  const dim = CARD_SIZES[size];

  const renderComp = (c: ComponentDef): React.ReactNode => {
    const v = resolveImg(data[c.id]);
    const vStyle = styleToCss(c.style);

    switch (c.type) {
      case "group":
        return (
          <div
            key={c.id}
            className="rounded-md p-3"
            style={{ gridColumn: `span ${c.span}`, border: `1px solid ${t.border}` }}
          >
            <p className="mb-2 text-caption" style={{ color: t.accent }}>
              {c.label}
            </p>
            <div className="grid grid-cols-12 items-start gap-2">
              {(c.children ?? []).map((child) => (
                <div key={child.id} style={{ gridColumn: `span ${child.span}` }}>
                  {renderComp(child)}
                </div>
              ))}
            </div>
          </div>
        );
      case "style":
        return (
          <div
            key={c.id}
            className="rounded-md px-3 py-2 text-title-sm"
            style={{
              gridColumn: `span ${c.span}`,
              background: t.surface,
              borderLeft: `3px solid ${t.accent}`,
              ...vStyle,
            }}
          >
            {c.label}
          </div>
        );
      case "derived": {
        const threshold = c.derive?.threshold ?? 1;
        const sources = c.derive?.sources ?? [];
        const rank = sources.filter((id) => (Number(data[id]) || 0) >= threshold).length;
        return (
          <div key={c.id} style={{ gridColumn: `span ${c.span}` }}>
            <p className="mb-0.5 text-caption" style={{ color: t.muted }}>
              {c.label}
            </p>
            <p className="text-display-sm" style={{ color: t.accent }}>
              {rank}
            </p>
          </div>
        );
      }
      case "image":
        return (
          <div key={c.id} style={{ gridColumn: `span ${c.span}` }}>
            {c.label && (
              <p className="mb-1 text-caption" style={{ color: t.muted }}>
                {c.label}
              </p>
            )}
            {v ? (
              <img
                src={v}
                alt={c.label}
                className="w-full rounded-md object-cover"
                style={{ border: `1px solid ${t.border}` }}
              />
            ) : (
              <div
                className="flex h-24 items-center justify-center rounded-md text-caption"
                style={{ background: t.surface, color: t.muted }}
              >
                无图
              </div>
            )}
          </div>
        );
      case "markdown":
        return (
          <div key={c.id} style={{ gridColumn: `span ${c.span}` }}>
            {c.label && (
              <p className="mb-1 text-caption" style={{ color: t.muted }}>
                {c.label}
              </p>
            )}
            {v ? (
              <div
                className="text-body-sm leading-relaxed [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_li]:ml-4 [&_li]:list-disc [&_p]:my-1 [&_strong]:font-semibold"
                style={{ color: t.ink, ...vStyle }}
                dangerouslySetInnerHTML={MdHtml(v)}
              />
            ) : (
              <p className="text-body-sm" style={{ color: t.muted }}>
                —
              </p>
            )}
          </div>
        );
      case "table": {
        const cols = c.columns ?? [];
        const rows = Array.isArray(data[c.id]) ? (data[c.id] as string[][]) : [];
        return (
          <div key={c.id} style={{ gridColumn: `span ${c.span}` }}>
            {c.label && (
              <p className="mb-1 text-caption" style={{ color: t.muted }}>
                {c.label}
              </p>
            )}
            <table
              className="w-full border-collapse text-body-sm"
              style={{ border: `1px solid ${t.border}` }}
            >
              <thead>
                <tr>
                  {cols.map((col, i) => (
                    <th
                      key={i}
                      className="px-2 py-1 text-left text-caption font-medium"
                      style={{ border: `1px solid ${t.border}`, background: t.surface, color: t.muted }}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length > 0 ? (
                  rows.map((r, ri) => (
                    <tr key={ri}>
                      {cols.map((_, ci) => (
                        <td key={ci} className="px-2 py-1" style={{ border: `1px solid ${t.border}`, color: t.ink }}>
                          {r[ci] ?? ""}
                        </td>
                      ))}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={Math.max(1, cols.length)} className="px-2 py-2 text-center text-caption" style={{ color: t.muted }}>
                      （空）
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      }
      case "clock": {
        const segs = c.segments ?? 6;
        const cur = Math.max(0, Math.min(segs, Number(data[c.id]) || 0));
        return (
          <div
            key={c.id}
            className="group/field relative flex flex-col items-center"
            style={{ gridColumn: `span ${c.span}` }}
          >
            {c.label && (
              <p className="mb-1 text-caption" style={{ color: t.muted }}>
                {c.label}
              </p>
            )}
            <ClockFace
              segments={segs}
              value={cur}
              accent={t.accent}
              muted={t.border}
              onClick={
                onBump
                  ? (i) => {
                      const target = i + 1;
                      if (target !== cur) onBump(c.id, target - cur);
                    }
                  : undefined
              }
            />
            {onBind && (
              <button
                className="absolute right-0 top-0 hidden rounded-xs px-1 text-[11px] group-hover/field:block"
                style={{ color: t.muted }}
                title="绑定面板变量"
                onClick={(e) => {
                  e.stopPropagation();
                  onBind(c.id);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                ⛓
              </button>
            )}
          </div>
        );
      }
      default: {
        // text / number / dropdown
        const numMin = c.min ?? 0;
        const numMax = c.max ?? 1000;
        const disp = c.display ?? "number";
        const useGlyph =
          c.type === "number" && disp !== "number" && numMax <= (c.glyphMax ?? 10);
        const numeric = c.type === "number" || /^-?\d+(\.\d+)?$/.test(v);
        return (
          <div key={c.id} className="group/field relative" style={{ gridColumn: `span ${c.span}` }}>
            {c.label && (
              <p className="mb-0.5 text-caption" style={{ color: t.muted }}>
                {c.label}
              </p>
            )}
            {useGlyph ? (
              <GlyphTrack
                count={numMax - numMin}
                filled={Math.max(0, Math.min(numMax - numMin, (Number(data[c.id]) || numMin) - numMin))}
                shape={disp as "circle" | "triangle" | "square"}
                accent={t.accent}
                onClick={
                  onBump
                    ? (i) => {
                        const cur = Number(data[c.id]) || numMin;
                        const target = numMin + i + 1;
                        if (target !== cur) onBump(c.id, target - cur);
                      }
                    : undefined
                }
              />
            ) : (
              <p className="text-body-sm" style={{ color: t.ink, ...vStyle }}>
                {v || (c.required ? "（未填写）" : "—")}
              </p>
            )}
            {onBind && (
              <button
                className="absolute right-0 top-0 hidden rounded-xs px-1 text-[11px] group-hover/field:block"
                style={{ color: t.muted }}
                title="绑定面板变量"
                onClick={(e) => {
                  e.stopPropagation();
                  onBind(c.id);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                ⛓
              </button>
            )}
            {onBump && !useGlyph && (c.type === "number" || numeric) && (
              <div
                className="absolute right-0 bottom-0 hidden items-center gap-0.5 group-hover/field:flex"
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {[1, -1].map((d) => (
                  <button
                    key={d}
                    className="rounded-xs px-1.5 text-[11px] font-bold hover:bg-primary/20"
                    style={{ color: t.accent }}
                    title={d > 0 ? "+1（右键 +5）" : "-1（右键 -5）"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onBump(c.id, d > 0 ? 1 : -1);
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onBump(c.id, d > 0 ? 5 : -5);
                    }}
                  >
                    {d > 0 ? "+1" : "-1"}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      }
    }
  };

  // ---------- 双面翻面 ----------
  const hasBack = flippable && !!backComponents?.length;
  const [flipped, setFlipped] = useState(false);
  const flipBtn = hasBack && (
    <button
      className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-hairline bg-canvas text-caption text-ink shadow-sm hover:border-primary hover:text-primary"
      title="翻面"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        setFlipped((f) => !f);
      }}
    >
      ⇄
    </button>
  );

  const faceBody = (comps: ComponentDef[]) => (
    <div
      className="grid grid-cols-12 items-start gap-3 rounded-lg p-5 shadow-md"
      style={{
        width: dim.w,
        minHeight: autoHeight ? 0 : dim.h,
        background: t.bg,
        color: t.ink,
        border: `1.5px solid ${t.border}`,
      }}
    >
      {comps.map(renderComp)}
    </div>
  );

  // 双面：翻转容器（正/反两面 3D 翻转动画）；两面各自带倾斜/烫金动效
  if (hasBack) {
    return (
      <div className="flip-scene self-start" style={{ width: dim.w }}>
        <div className="flip-inner" style={{ transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)" }}>
          <div className="flip-face">
            <div className="relative">
              {flat ? faceBody(components) : <TiltBody width={dim.w}>{faceBody(components)}</TiltBody>}
              {flipBtn}
            </div>
          </div>
          <div className="flip-face flip-back">
            <div className="relative">
              {flat ? (
                faceBody(backComponents!)
              ) : (
                <TiltBody width={dim.w}>{faceBody(backComponents!)}</TiltBody>
              )}
              {flipBtn}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (flat) {
    return (
      <div className="self-start" style={{ width: dim.w }}>
        <div
          className="grid grid-cols-12 items-start gap-3 rounded-lg p-5 shadow-md"
          style={{
            width: dim.w,
            minHeight: autoHeight ? 0 : dim.h,
            background: t.bg,
            color: t.ink,
            border: `1.5px solid ${t.border}`,
          }}
        >
          {components.map(renderComp)}
        </div>
      </div>
    );
  }

  return (
    <div className="self-start" style={{ width: dim.w }}>
      <TiltBody width={dim.w}>{faceBody(components)}</TiltBody>
    </div>
  );
}
