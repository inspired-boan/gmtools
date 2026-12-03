import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import CollectDialog from "./CollectDialog";
import {
  CARD_SIZES,
  CARD_THEMES,
  type ComponentDef,
  type TemplateDto,
} from "../types";
import CardRenderer, { ClockFace, GlyphTrack } from "./CardRenderer";
import { useTree } from "../store";

interface NodeBrief {
  nodeId: string;
  name: string;
}

interface CardData {
  templateId: string;
  data: Record<string, unknown>;
}

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export default function CardPane({ nodeId }: { nodeId: string }) {
  const [card, setCard] = useState<CardData | null>(null);
  const [tpl, setTpl] = useState<TemplateDto | null>(null);
  const [tplMissing, setTplMissing] = useState(false);
  const [templates, setTemplates] = useState<NodeBrief[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "dirty">("saved");
  const [formHidden, setFormHidden] = useState(false);
  const [collectOpen, setCollectOpen] = useState(false);
  const [effectOn, setEffectOn] = useState(true); // 悬停 3D/烫金开关（按卡片记忆）
  const timer = useRef<number | null>(null);
  const pending = useRef(false);
  const stateRef = useRef<CardData | null>(null);
  stateRef.current = card;

  const flushSave = useCallback(async () => {
    const cur = stateRef.current;
    if (!pending.current || !cur) return;
    pending.current = false;
    try {
      await invoke("save_card", { nodeId, templateId: cur.templateId, data: cur.data });
      setSaveState("saved");
    } catch (e) {
      setError(String(e));
    }
  }, [nodeId]);

  const scheduleSave = () => {
    pending.current = true;
    setSaveState("dirty");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flushSave(), 800);
  };

  useEffect(() => {
    void (async () => {
      try {
        const c = await invoke<CardData | null>("get_card", { nodeId });
        setCard(c);
        if (c) {
          try {
            setTpl(await invoke<TemplateDto>("get_template", { nodeId: c.templateId }));
            setTplMissing(false);
          } catch {
            setTpl(null);
            setTplMissing(true);
          }
        } else {
          setTemplates(await invoke<NodeBrief[]>("list_templates_for", { nodeId }));
        }
        try {
          const saved = await invoke<string | null>("get_setting", { key: `cardeffect:${nodeId}` });
          if (saved !== null) setEffectOn(saved === "1");
        } catch {
          /* 默认开 */
        }
        setLoaded(true);
      } catch (e) {
        setError(String(e));
        setLoaded(true);
      }
    })();
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
      void flushSave();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  const chooseTemplate = async (templateId: string) => {
    try {
      await invoke("save_card", { nodeId, templateId, data: {} });
      const c = await invoke<CardData | null>("get_card", { nodeId });
      setCard(c);
      setTpl(await invoke<TemplateDto>("get_template", { nodeId: templateId }));
      setTplMissing(false);
    } catch (e) {
      setError(String(e));
    }
  };

  const setValue = (compId: string, value: unknown) => {
    setCard((c) => (c ? { ...c, data: { ...c.data, [compId]: value } } : c));
    scheduleSave();
  };

  const uploadImage = async (compId: string, file: File) => {
    try {
      const ext = (file.name.split(".").pop() ?? "png").toLowerCase();
      const ref = await invoke<{ id: string; ext: string }>("save_image", {
        dataBase64: await fileToBase64(file),
        ext,
      });
      setValue(compId, `gm-img://${ref.id}.${ref.ext}`);
    } catch (e) {
      setError(String(e));
    }
  };

  if (error) return <div className="p-6 text-body-sm text-error">{error}</div>;
  if (!loaded) return <div className="p-6 text-body-sm text-muted-soft">加载中…</div>;

  // 引导态：未选模板（或模板丢失重选）
  if (!card || !tpl) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center">
        <div className="w-96 rounded-lg border border-hairline bg-canvas p-6 text-center shadow-sm">
          <h2 className="text-title-md text-ink">
            {tplMissing ? "模板已丢失，请重新选择" : "选择一个模板"}
          </h2>
          <p className="mt-1 text-caption text-muted">
            可选模板 = 本规则下的模板 + 全局模板（无规则归属）
          </p>
          {templates.length > 0 ? (
            <div className="mt-4 space-y-2">
              {templates.map((t) => (
                <button
                  key={t.nodeId}
                  className="h-10 w-full rounded-md border border-hairline bg-canvas px-3 text-body-sm text-ink hover:border-primary hover:text-primary"
                  onClick={() => void chooseTemplate(t.nodeId)}
                >
                  {t.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-body-sm text-muted">
              还没有可用模板——先在某规则下新建「模板」节点并设计它。
            </p>
          )}
        </div>
      </div>
    );
  }

  const inputCls =
    "h-9 w-full rounded-md border border-hairline bg-canvas px-3 text-body-sm text-ink focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15";

  const renderField = (c: ComponentDef): React.ReactNode => {
    const raw = card.data[c.id];
    const value = typeof raw === "string" || typeof raw === "number" ? raw : "";
    const star = c.required && <span className="text-error">*</span>;

    switch (c.type) {
      case "text":
        return (
          <label key={c.id} className="block" style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 block text-caption text-muted-soft">
              {c.label} {star}
            </span>
            <input
              className={inputCls}
              placeholder={c.placeholder}
              value={value}
              onChange={(e) => setValue(c.id, e.target.value)}
            />
          </label>
        );
      case "number": {
        const numMin = c.min ?? 0;
        const numMax = c.max ?? 1000;
        const disp = c.display ?? "number";
        const clamp = (n: number) => Math.max(numMin, Math.min(numMax, n));
        const useGlyph = disp !== "number" && numMax <= (c.glyphMax ?? 10);
        const cur = Number(value) || numMin;
        return (
          <label key={c.id} className="block" style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 block text-caption text-muted-soft">
              {c.label} {star}
            </span>
            {useGlyph ? (
              <div className="rounded-md border border-hairline bg-canvas px-2.5 py-2">
                <GlyphTrack
                  count={numMax - numMin}
                  filled={Math.max(0, Math.min(numMax - numMin, cur - numMin))}
                  shape={disp as "circle" | "triangle" | "square"}
                  accent="#cc785c"
                  onClick={(i) => {
                    const target = numMin + i + 1;
                    setValue(c.id, target !== cur ? target : numMin);
                  }}
                />
              </div>
            ) : (
              <div className="flex items-start gap-1">
                <input
                  type="number"
                  min={numMin}
                  max={numMax}
                  className={`${inputCls} min-w-0 flex-1`}
                  value={value}
                  onChange={(e) =>
                    setValue(
                      c.id,
                      e.target.value === "" ? undefined : clamp(Number(e.target.value)),
                    )
                  }
                />
                <div className="flex shrink-0 flex-col gap-0.5">
                  {[1, -1].map((d) => (
                    <button
                      key={d}
                      className="h-[17px] w-7 rounded-sm border border-hairline text-[11px] font-bold leading-none text-primary hover:border-primary hover:bg-primary/10"
                      title={d > 0 ? "+1" : "-1"}
                      onClick={() => setValue(c.id, clamp((Number(value) || numMin) + d))}
                    >
                      {d > 0 ? "+1" : "-1"}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </label>
        );
      }
      case "markdown":
        return (
          <label key={c.id} className="block" style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 block text-caption text-muted-soft">
              {c.label} {star}
            </span>
            <textarea
              className="h-28 w-full rounded-md border border-hairline bg-canvas px-3 py-2 text-body-sm text-ink focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              placeholder={c.placeholder ?? "支持 markdown"}
              value={value}
              onChange={(e) => setValue(c.id, e.target.value)}
            />
          </label>
        );
      case "dropdown":
        return (
          <label key={c.id} className="block" style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 block text-caption text-muted-soft">
              {c.label} {star}
            </span>
            <select
              className={inputCls}
              value={value}
              onChange={(e) => setValue(c.id, e.target.value)}
            >
              <option value="">（未选择）</option>
              {(c.options ?? [])
                .filter((o) => o.trim())
                .map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
            </select>
          </label>
        );
      case "image": {
        const src =
          typeof card.data[c.id] === "string"
            ? (card.data[c.id] as string).replace(
                /gm-img:\/\/([A-Za-z0-9][A-Za-z0-9.-]*)/g,
                (_, p1) => convertFileSrc(p1, "gm-img"),
              )
            : "";
        return (
          <div key={c.id} style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 block text-caption text-muted-soft">
              {c.label} {star}
            </span>
            {src ? (
              <div className="relative">
                <img src={src} alt={c.label} className="max-h-48 rounded-md object-cover" />
                <button
                  className="absolute top-1 right-1 rounded-xs bg-ink/60 px-1.5 py-0.5 text-caption text-on-dark"
                  onClick={() => setValue(c.id, undefined)}
                >
                  移除
                </button>
              </div>
            ) : (
              <label className="flex h-24 cursor-pointer items-center justify-center rounded-md border border-dashed border-hairline text-caption text-muted hover:border-primary hover:text-primary">
                点击上传图片
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadImage(c.id, f);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
        );
      }
      case "derived": {
        const threshold = c.derive?.threshold ?? 1;
        const sources = c.derive?.sources ?? [];
        const rank = sources.filter((id) => (Number(card.data[id]) || 0) >= threshold).length;
        return (
          <div key={c.id} style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 block text-caption text-muted-soft" title="自动计算：该属性下行动数值 ≥1 的数量">
              {c.label}（自动）
            </span>
            <div className="flex h-9 items-center rounded-md border border-hairline bg-surface-soft px-3">
              <span className="text-title-md text-primary">{rank}</span>
            </div>
          </div>
        );
      }
      case "clock": {
        const segs = c.segments ?? 6;
        const cur = Math.max(0, Math.min(segs, Number(card.data[c.id]) || 0));
        return (
          <div key={c.id} className="flex flex-col items-center" style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 text-caption text-muted-soft">
              {c.label} {star}（{cur}/{segs}）
            </span>
            <ClockFace
              segments={segs}
              value={cur}
              accent="#cc785c"
              muted="#e6dfd8"
              size={88}
              onClick={(i) => {
                const target = i + 1;
                setValue(c.id, target !== cur ? target : i);
              }}
            />
          </div>
        );
      }
      case "table": {
        const cols = c.columns ?? [];
        const rows: string[][] = Array.isArray(card.data[c.id])
          ? (card.data[c.id] as string[][])
          : [];
        const setRows = (next: string[][]) => setValue(c.id, next);
        return (
          <div key={c.id} style={{ gridColumn: `span ${c.span}` }}>
            <span className="mb-1 block text-caption text-muted-soft">
              {c.label} {star}
            </span>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  {cols.map((col, i) => (
                    <th
                      key={i}
                      className="border border-hairline bg-surface-soft px-1 py-1 text-left text-caption text-muted"
                    >
                      {col}
                    </th>
                  ))}
                  <th className="w-8 border border-hairline bg-surface-soft" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={ri}>
                    {cols.map((_, ci) => (
                      <td key={ci} className="border border-hairline p-0">
                        <input
                          className="h-7 w-full min-w-0 bg-transparent px-1.5 text-caption text-body focus:bg-canvas focus:outline-none"
                          value={r[ci] ?? ""}
                          onChange={(e) =>
                            setRows(
                              rows.map((row, i) =>
                                i === ri ? row.map((v, j) => (j === ci ? e.target.value : v)) : row,
                              ),
                            )
                          }
                        />
                      </td>
                    ))}
                    <td className="border border-hairline text-center">
                      <button
                        className="text-caption text-muted hover:text-error"
                        title="删除行"
                        onClick={() => setRows(rows.filter((_, i) => i !== ri))}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              className="mt-1 h-7 w-full rounded-sm border border-dashed border-hairline text-caption text-muted hover:border-primary hover:text-primary"
              onClick={() => setRows([...rows, cols.map(() => "")])}
            >
              + 添加行
            </button>
          </div>
        );
      }
      case "group":
        return (
          <fieldset
            key={c.id}
            className="rounded-md border border-hairline p-3"
            style={{ gridColumn: `span ${c.span}` }}
          >
            <legend className="px-1 text-caption text-primary">{c.label}</legend>
            <div className="grid grid-cols-12 items-start gap-3">{(c.children ?? []).map(renderField)}</div>
          </fieldset>
        );
      case "style":
        return null; // 风格区块是装饰组件，不产生填写项
      default:
        return null;
    }
  };

  return (
    <div className="flex h-full min-h-0">
      {/* 左：填写表单（可收起） */}
      {!formHidden && (
        <div className="flex w-[420px] shrink-0 flex-col border-r border-hairline">
          <div className="flex items-center border-b border-hairline-soft px-4 py-2">
            <p className="text-title-sm text-ink">填写</p>
            <span className="ml-auto text-caption text-muted-soft">
              {saveState === "dirty" ? "未保存" : "已自动保存"}
            </span>
            <button
              className="ml-3 h-7 rounded-md border border-hairline px-2 text-caption text-ink hover:border-primary hover:text-primary"
              title="复制一份到某个卡片库"
              onClick={() => setCollectOpen(true)}
            >
              ★ 收藏
            </button>
            <button
              className="ml-3 h-7 w-7 rounded-md text-caption text-muted hover:bg-surface-soft hover:text-ink"
              title="收起填写面板"
              onClick={() => setFormHidden(true)}
            >
              ‹
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <div className="grid grid-cols-12 items-start gap-3">{tpl.components.map(renderField)}</div>
            {tpl.backComponents.length > 0 && (
              <>
                <div className="my-4 flex items-center gap-2">
                  <span className="text-caption text-muted-soft">— 卡片反面 —</span>
                  <div className="h-px flex-1 bg-hairline" />
                </div>
                <div className="grid grid-cols-12 items-start gap-3">
                  {tpl.backComponents.map(renderField)}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 右：实时预览 */}
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="flex items-center border-b border-hairline-soft px-4 py-2">
          {formHidden ? (
            <button
              className="h-7 rounded-md px-2 text-caption text-muted hover:bg-surface-soft hover:text-ink"
              title="展开填写面板"
              onClick={() => setFormHidden(false)}
            >
              › 展开填写
            </button>
          ) : (
            <p className="text-title-sm text-ink">预览</p>
          )}
          <button
            className={`ml-3 h-7 rounded-md px-2 text-caption ${
              effectOn ? "bg-surface-cream-strong text-ink" : "border border-hairline text-muted hover:bg-surface-soft"
            }`}
            title="开关卡片悬停 3D/烫金效果"
            onClick={() => {
              const next = !effectOn;
              setEffectOn(next);
              void invoke("set_setting", { key: `cardeffect:${nodeId}`, value: next ? "1" : "0" }).catch(
                () => {},
              );
            }}
          >
            ✨ 动效
          </button>
          <span className="ml-3 text-caption text-muted-soft">
            {CARD_THEMES[tpl.theme].name} · {CARD_SIZES[tpl.size].name}
          </span>
        </div>
        <div className="flex flex-1 justify-center overflow-y-auto bg-surface-soft p-6">
          <CardRenderer
            components={tpl.components}
            backComponents={tpl.backComponents}
            flippable
            data={card.data}
            theme={tpl.theme}
            size={tpl.size}
            autoHeight={tpl.autoHeight}
            flat={!effectOn}
          />
        </div>
      </div>

      {collectOpen && (
        <CollectDialog
          kind="card"
          sourceNodeId={nodeId}
          onClose={() => setCollectOpen(false)}
          onDone={() => void useTree.getState().load()}
        />
      )}
    </div>
  );
}
