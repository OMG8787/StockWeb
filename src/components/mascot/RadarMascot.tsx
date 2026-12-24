import type { MascotMood } from "@/lib/indicators/types";
import { mascotLook, type MascotLook } from "./mascotMoods";

/**
 * 雷達小精靈：本站原創吉祥物（軟糖身體＋頭頂小雷達天線），依市場情緒換五種表情。
 * - mood 與 line 一律來自資料層（MarketDashboard／StockGauges 的 mascot），畫面不自己編台詞、不自己判斷心情。
 * - 純 SVG＋CSS 動畫（globals.css 的 mascot-*），沒有 hooks，伺服器元件與用戶端元件都能用。
 * - 系統設定「減少動態效果」時動畫全部關閉（globals.css 最後一段）。
 * - sleeping＝休市／收盤後的閉眼睡覺待機（畫面依 getMarketStatus 判斷，見 LiveMascot；不是第六種 MascotMood）。
 */
const INK = "#2b2540";
const SIZE_PX = { xs: 32, sm: 56, md: 84, lg: 112 } as const;

export default function RadarMascot({
  mood,
  line,
  size = "md",
  sleeping = false,
  className = "",
}: {
  mood: MascotMood | null | undefined;
  sleeping?: boolean;
  /** 台詞泡泡文字（資料層的 mascot.line）；省略就不顯示泡泡。 */
  line?: string | null;
  size?: keyof typeof SIZE_PX;
  className?: string;
}) {
  const base = mascotLook(mood);
  const look: MascotLook = sleeping ? { ...base, ...SLEEP_OVERRIDE, label: `${base.label}・收盤睡覺中` } : base;
  const px = SIZE_PX[size];
  const figure = <MascotSvg look={look} px={px} />;
  if (!line) return <span className={`inline-flex shrink-0 ${className}`}>{figure}</span>;
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <span className="shrink-0">{figure}</span>
      <p
        className="mascot-bubble relative min-w-0 rounded-2xl border border-(--gridline) bg-(--surface-2) px-3 py-2 text-sm leading-snug text-(--text-primary)"
        style={{ boxShadow: "var(--shadow-soft)" }}
      >
        {/* 泡泡尾巴（指向左邊的小精靈） */}
        <span
          aria-hidden
          className="absolute -left-[7px] top-1/2 h-3 w-3 -translate-y-1/2 rotate-45 border-b border-l border-(--gridline) bg-(--surface-2)"
        />
        <span className="relative">{line}</span>
      </p>
    </div>
  );
}

/** 睡覺：閉眼、小嘴、慢慢呼吸、不冒汗不閃星星（身體顏色仍依資料層心情）。 */
const SLEEP_OVERRIDE = { eyes: "closed", mouth: "smile", sweat: false, sparkle: false, motion: "breathe" } as const;

function MascotSvg({ look, px }: { look: MascotLook; px: number }) {
  const motionClass =
    look.motion === "shake" ? "mascot-anim-shake" : look.motion === "bounce" ? "mascot-anim-bounce" : "mascot-anim-breathe";
  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 120 120"
      role="img"
      aria-label={`雷達小精靈（${look.label}）`}
      data-mood-label={look.label}
      className="overflow-visible"
    >
      <title>{`雷達小精靈（${look.label}）`}</title>
      {/* 地上的影子 */}
      <ellipse cx="60" cy="112" rx="30" ry="4" fill={INK} opacity="0.12" />
      <g className={`mascot-body ${motionClass}`}>
        {/* 頭頂雷達：天線＋小碟子＋會發波的燈 */}
        <path d="M60 32 L60 16" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <path d="M47 20 Q60 32 73 20" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
        <circle cx="60" cy="12" r="8" fill="var(--candy-lemon)" className="mascot-ping" />
        <circle cx="60" cy="12" r="4.5" fill="var(--candy-lemon)" stroke={INK} strokeWidth="2" />
        {/* 手 */}
        {look.motion === "bounce" ? (
          <>
            <ellipse cx="18" cy="60" rx="6" ry="10" transform="rotate(-30 18 60)" fill={look.body} stroke={INK} strokeOpacity="0.15" strokeWidth="2" />
            <ellipse cx="102" cy="60" rx="6" ry="10" transform="rotate(30 102 60)" fill={look.body} stroke={INK} strokeOpacity="0.15" strokeWidth="2" />
          </>
        ) : (
          <>
            <ellipse cx="20" cy="84" rx="6" ry="9" transform="rotate(25 20 84)" fill={look.body} stroke={INK} strokeOpacity="0.15" strokeWidth="2" />
            <ellipse cx="100" cy="84" rx="6" ry="9" transform="rotate(-25 100 84)" fill={look.body} stroke={INK} strokeOpacity="0.15" strokeWidth="2" />
          </>
        )}
        {/* 軟糖身體 */}
        <path
          d="M60 30 C88 30 100 52 100 76 C100 98 84 108 60 108 C36 108 20 98 20 76 C20 52 32 30 60 30 Z"
          fill={look.body}
          stroke={INK}
          strokeOpacity="0.15"
          strokeWidth="2"
        />
        {/* 高光 */}
        <ellipse cx="42" cy="46" rx="8" ry="5" transform="rotate(-30 42 46)" fill="#ffffff" opacity="0.45" />
        <ellipse cx="60" cy="94" rx="20" ry="10" fill={look.belly} opacity="0.85" />
        {/* 腮紅 */}
        <ellipse cx="36" cy="79" rx="6" ry="3.5" fill="#ff6f9a" opacity="0.35" />
        <ellipse cx="84" cy="79" rx="6" ry="3.5" fill="#ff6f9a" opacity="0.35" />
        <Eyes kind={look.eyes} />
        <Mouth kind={look.mouth} />
        {look.sweat && (
          <path d="M90 46 C86 53 86 57 90 58 C94 57 94 53 90 46 Z" fill="#a9dcff" stroke={INK} strokeOpacity="0.3" strokeWidth="1.2" />
        )}
      </g>
      {look.eyes === "closed" && (
        <g fill={INK} fontWeight="700" fontFamily="sans-serif">
          <text className="mascot-zzz" x="92" y="40" fontSize="14">z</text>
          <text className="mascot-zzz" style={{ animationDelay: "0.8s" }} x="102" y="28" fontSize="11">z</text>
        </g>
      )}
      {look.sparkle && (
        <g fill="var(--candy-lemon)" stroke={INK} strokeOpacity="0.3" strokeWidth="1">
          <path className="mascot-twinkle" d={star(12, 40, 6)} />
          <path className="mascot-twinkle" style={{ animationDelay: "0.5s" }} d={star(108, 34, 5)} />
          <path className="mascot-twinkle" style={{ animationDelay: "0.9s" }} d={star(106, 100, 4)} />
        </g>
      )}
    </svg>
  );
}

/** 四角星 path。 */
function star(cx: number, cy: number, r: number): string {
  const k = r * 0.32;
  return `M${cx} ${cy - r} L${cx + k} ${cy - k} L${cx + r} ${cy} L${cx + k} ${cy + k} L${cx} ${cy + r} L${cx - k} ${cy + k} L${cx - r} ${cy} L${cx - k} ${cy - k} Z`;
}

function Eyes({ kind }: { kind: MascotLook["eyes"] }) {
  if (kind === "closed") {
    return (
      <g fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round">
        <path d="M40 65 Q47 71 54 65" />
        <path d="M66 65 Q73 71 80 65" />
      </g>
    );
  }
  if (kind === "arc") {
    return (
      <g fill="none" stroke={INK} strokeWidth="3.2" strokeLinecap="round">
        <path d="M40 68 Q47 60 54 68" />
        <path d="M66 68 Q73 60 80 68" />
      </g>
    );
  }
  if (kind === "star") {
    return (
      <g fill={INK}>
        <path d={star(47, 65, 7)} />
        <path d={star(73, 65, 7)} />
      </g>
    );
  }
  if (kind === "wide") {
    return (
      <g>
        <g fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round">
          <path d="M39 53 Q46 49 53 52" />
          <path d="M81 53 Q74 49 67 52" />
        </g>
        <g className="mascot-eye">
          <circle cx="47" cy="65" r="7.5" fill="#ffffff" stroke={INK} strokeWidth="2" />
          <circle cx="73" cy="65" r="7.5" fill="#ffffff" stroke={INK} strokeWidth="2" />
          <circle cx="47" cy="66" r="2.6" fill={INK} />
          <circle cx="73" cy="66" r="2.6" fill={INK} />
        </g>
      </g>
    );
  }
  return (
    <g>
      {kind === "worried" && (
        <g fill="none" stroke={INK} strokeWidth="2.6" strokeLinecap="round">
          <path d="M40 58 L52 54" />
          <path d="M80 58 L68 54" />
        </g>
      )}
      <g className="mascot-eye">
        <ellipse cx="47" cy="66" rx="4" ry="5" fill={INK} />
        <ellipse cx="73" cy="66" rx="4" ry="5" fill={INK} />
        <circle cx="48.4" cy="64.2" r="1.4" fill="#ffffff" />
        <circle cx="74.4" cy="64.2" r="1.4" fill="#ffffff" />
      </g>
    </g>
  );
}

function Mouth({ kind }: { kind: MascotLook["mouth"] }) {
  switch (kind) {
    case "o":
      return <ellipse cx="60" cy="83" rx="4" ry="5" fill={INK} />;
    case "frown":
      return <path d="M54 85 Q60 79 66 85" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />;
    case "smile":
      return <path d="M54 79 Q60 85 66 79" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />;
    case "grin":
      return (
        <g>
          <path d="M52 78 Q60 89 68 78 Z" fill={INK} strokeLinejoin="round" stroke={INK} strokeWidth="1.5" />
          <path d="M56 83 Q60 86.5 64 83 Q60 81 56 83 Z" fill="#ff8fa8" />
        </g>
      );
    case "open":
      return (
        <g>
          <path d="M51 77 Q60 94 69 77 Z" fill={INK} strokeLinejoin="round" stroke={INK} strokeWidth="1.5" />
          <path d="M55 85 Q60 90 65 85 Q60 82 55 85 Z" fill="#ff8fa8" />
        </g>
      );
  }
}
