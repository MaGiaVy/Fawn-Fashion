'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import './landing.css';

const STOPS = [0, 0.35, 0.61, 0.71, 1] as const;

const CHAPTERS = [
  { id: 0, label: 'I · Hồi Ức', keepMobile: true },
  { id: 1, label: 'II · Chuyển Giao', keepMobile: false },
  { id: 2, label: 'III · Thớ Vải', keepMobile: false },
  { id: 3, label: 'IV · Dòng Chảy', keepMobile: false },
  { id: 4, label: 'V · Cửa Hàng', keepMobile: true },
] as const;

const FILM_CARDS = [
  { img: '/images/hero_1968_editorial.jpg', title: 'Bản In Sài Gòn', year: '1968' },
  { img: '/images/look_trench_heritage.jpg', title: 'Măng-tô Di Sản', year: '1982' },
  { img: '/images/look_ivory_vest.jpg', title: 'Áo Vest Ngà', year: '2008' },
  { img: '/images/look_blazer_sand.jpg', title: 'Blazer Cát Sa Mạc', year: '2020' },
  { img: '/images/look_skirt_pattern.jpg', title: 'Chân Váy Kiến Trúc', year: '2026' },
] as const;

const MOTE_X = [8, 19, 31, 46, 58, 72, 84, 92, 14, 39, 64, 79];

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x: number) => {
  const c = clamp(x);
  return c * c * (3 - 2 * c);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function ScrollWorldLanding() {
  const [is26, setIs26] = useState(false);
  const [activeChapter, setActiveChapter] = useState(0);
  const [displayYear, setDisplayYear] = useState(1968);

  const progFillRef = useRef<HTMLSpanElement | null>(null);
  const atmosGlowRef = useRef<HTMLDivElement | null>(null);
  const atmosGrainRef = useRef<HTMLDivElement | null>(null);
  const motesRef = useRef<HTMLDivElement | null>(null);
  const silkPathRef = useRef<SVGPathElement | null>(null);
  const silkDotRef = useRef<SVGCircleElement | null>(null);

  const s1Ref = useRef<HTMLElement | null>(null);
  const s1HeadRef = useRef<HTMLDivElement | null>(null);
  const s1FrameRef = useRef<HTMLDivElement | null>(null);
  const s1ImgRef = useRef<HTMLImageElement | null>(null);
  const s1FootRef = useRef<HTMLDivElement | null>(null);
  const s1VerseRef = useRef<HTMLDivElement | null>(null);

  const s2Ref = useRef<HTMLElement | null>(null);
  const s2Img68Ref = useRef<HTMLImageElement | null>(null);
  const s2Img26Ref = useRef<HTMLImageElement | null>(null);
  const s2Veil26Ref = useRef<HTMLDivElement | null>(null);
  const s2Copy68Ref = useRef<HTMLDivElement | null>(null);
  const s2Copy26Ref = useRef<HTMLDivElement | null>(null);
  const sunSeamRef = useRef<HTMLDivElement | null>(null);

  const s3Ref = useRef<HTMLElement | null>(null);
  const s3HeadRef = useRef<HTMLDivElement | null>(null);
  const s3StageRef = useRef<HTMLDivElement | null>(null);
  const pCoreRef = useRef<HTMLElement | null>(null);
  const pTLRef = useRef<HTMLElement | null>(null);
  const pTRRef = useRef<HTMLElement | null>(null);
  const pBLRef = useRef<HTMLElement | null>(null);
  const pBRRef = useRef<HTMLElement | null>(null);

  const s4Ref = useRef<HTMLElement | null>(null);
  const filmRailRef = useRef<HTMLDivElement | null>(null);
  const filmCardRefs = useRef<(HTMLElement | null)[]>([]);
  const s5Ref = useRef<HTMLElement | null>(null);

  const jumpTo = (idx: number) => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({
      top: STOPS[idx] * maxScroll,
      behavior: reduced ? 'auto' : 'smooth',
    });
  };

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const silkPath = silkPathRef.current;
    const silkLen = silkPath ? silkPath.getTotalLength() : 1;
    if (silkPath) {
      silkPath.style.strokeDasharray = String(silkLen);
      silkPath.style.strokeDashoffset = String(silkLen);
    }

    let nx = 0;
    let ny = 0;
    let curP = 0;
    let tgtP = 0;
    let lastIs26 = false;
    let lastActive = 0;
    let lastYear = 1968;
    let rafId = 0;

    const readScroll = () => {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      tgtP = clamp((window.scrollY || window.pageYOffset) / maxScroll, 0, 1);
    };

    const onPointerMove = (e: PointerEvent) => {
      nx = (e.clientX / window.innerWidth - 0.5) * 2;
      ny = (e.clientY / window.innerHeight - 0.5) * 2;
    };

    window.addEventListener('scroll', readScroll, { passive: true });
    window.addEventListener('resize', readScroll);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    readScroll();
    curP = tgtP;

    const tick = () => {
      curP += (tgtP - curP) * (reduced ? 1 : 0.085);
      const p = curP;

      if (progFillRef.current) {
        progFillRef.current.style.transform = `scaleX(${p.toFixed(4)})`;
      }

      const yr = Math.round(lerp(1968, 2026, smooth(clamp((p - 0.08) / 0.82, 0, 1))));
      if (yr !== lastYear) {
        lastYear = yr;
        setDisplayYear(yr);
      }

      const eraT = smooth(clamp((p - 0.28) / 0.18, 0, 1));
      const nextIs26 = eraT > 0.5;
      if (nextIs26 !== lastIs26) {
        lastIs26 = nextIs26;
        setIs26(nextIs26);
      }

      const nextActive = p < 0.22 ? 0 : p < 0.46 ? 1 : p < 0.68 ? 2 : p < 0.85 ? 3 : 4;
      if (nextActive !== lastActive) {
        lastActive = nextActive;
        setActiveChapter(nextActive);
      }

      if (atmosGrainRef.current) atmosGrainRef.current.style.opacity = lerp(0.24, 0.03, eraT).toFixed(3);
      if (atmosGlowRef.current) atmosGlowRef.current.style.opacity = lerp(1, 0.22, eraT).toFixed(3);
      if (motesRef.current) motesRef.current.style.opacity = lerp(0.9, 0, eraT).toFixed(3);

      if (silkPath && silkDotRef.current) {
        silkPath.style.strokeDashoffset = (silkLen * (1 - p)).toFixed(1);
        const pt = silkPath.getPointAtLength(silkLen * p);
        silkDotRef.current.setAttribute('cx', pt.x.toFixed(1));
        silkDotRef.current.setAttribute('cy', pt.y.toFixed(1));
        const silkOp = p > 0.85 ? clamp(1 - (p - 0.85) / 0.07) : 0.72;
        silkPath.style.opacity = silkOp.toFixed(2);
        silkDotRef.current.style.opacity = silkOp.toFixed(2);
      }

      const op1 = p <= 0.19 ? 1 : smooth(1 - (p - 0.19) / 0.08);
      const op2 =
        p < 0.18 ? 0 : p <= 0.26 ? smooth((p - 0.18) / 0.08) : p <= 0.44 ? 1 : smooth(1 - (p - 0.44) / 0.08);
      const op3 =
        p < 0.43 ? 0 : p <= 0.51 ? smooth((p - 0.43) / 0.08) : p <= 0.65 ? 1 : smooth(1 - (p - 0.65) / 0.08);
      const op4 =
        p < 0.64 ? 0 : p <= 0.71 ? smooth((p - 0.64) / 0.07) : p <= 0.83 ? 1 : smooth(1 - (p - 0.83) / 0.07);
      const op5 = p < 0.82 ? 0 : smooth((p - 0.82) / 0.08);

      const scenes: [HTMLElement | null, number][] = [
        [s1Ref.current, op1],
        [s2Ref.current, op2],
        [s3Ref.current, op3],
        [s4Ref.current, op4],
        [s5Ref.current, op5],
      ];
      scenes.forEach(([el, op]) => {
        if (!el) return;
        el.style.opacity = op.toFixed(3);
        el.classList.toggle('is-live', op > 0.4);
      });

      if (op1 > 0.01 && s1FrameRef.current && s1ImgRef.current && s1HeadRef.current && s1FootRef.current && s1VerseRef.current) {
        const t1 = smooth(clamp(p / 0.21, 0, 1));
        const ix = lerp(window.innerWidth <= 900 ? 7 : 27, 0, t1);
        s1FrameRef.current.style.clipPath = `inset(${lerp(31, 0, t1).toFixed(2)}% ${ix.toFixed(2)}% ${lerp(17, 0, t1).toFixed(2)}% ${ix.toFixed(2)}%)`;
        s1ImgRef.current.style.transform = `scale(${lerp(1.12, 1.02, t1).toFixed(4)})`;
        s1ImgRef.current.style.filter = `sepia(${lerp(0.55, 0.28, t1).toFixed(3)}) contrast(0.98) brightness(0.96)`;
        s1HeadRef.current.style.opacity = (1 - t1 * 1.45).toFixed(3);
        s1HeadRef.current.style.transform = `translate3d(0, ${(-t1 * 42).toFixed(1)}px, 0)`;
        s1FootRef.current.style.opacity = (1 - t1 * 1.5).toFixed(3);
        s1FootRef.current.style.transform = `translate3d(0, ${(t1 * 36).toFixed(1)}px, 0)`;
        const vt = smooth((t1 - 0.45) / 0.42);
        s1VerseRef.current.style.opacity = vt.toFixed(3);
        s1VerseRef.current.style.transform = `translate3d(0, ${lerp(18, 0, vt).toFixed(1)}px, 0)`;
      }

      if (op2 > 0.01 && s2Veil26Ref.current && sunSeamRef.current && s2Img68Ref.current && s2Img26Ref.current && s2Copy68Ref.current && s2Copy26Ref.current) {
        const t2 = smooth(clamp((p - 0.23) / 0.21, 0, 1));
        const edge = lerp(114, -14, t2);
        const maskStr = `linear-gradient(104deg, transparent ${(edge - 12).toFixed(1)}%, #000 ${(edge + 12).toFixed(1)}%)`;
        s2Veil26Ref.current.style.webkitMaskImage = maskStr;
        s2Veil26Ref.current.style.maskImage = maskStr;
        sunSeamRef.current.style.left = `${edge.toFixed(1)}%`;
        sunSeamRef.current.style.opacity = Math.sin(t2 * Math.PI).toFixed(3);
        const sc2 = lerp(1.02, 1.08, t2);
        s2Img68Ref.current.style.transform = `scale(${sc2.toFixed(4)})`;
        s2Img26Ref.current.style.transform = `scale(${sc2.toFixed(4)})`;
        s2Copy68Ref.current.style.opacity = clamp(1 - smooth((t2 - 0.48) / 0.32)).toFixed(3);
        s2Copy26Ref.current.style.opacity = smooth((t2 - 0.22) / 0.36).toFixed(3);
      }

      if (op3 > 0.01 && s3HeadRef.current && s3StageRef.current && pCoreRef.current && pTLRef.current && pTRRef.current && pBLRef.current && pBRRef.current) {
        const t3 = smooth(clamp((p - 0.46) / 0.17, 0, 1));
        const mob = window.innerWidth <= 900;
        const dx = mob ? 24 : 30;
        const dy = mob ? 17 : 16;
        const tx = reduced ? 0 : -ny * 3.5;
        const ty = reduced ? 0 : nx * 4.5;
        s3HeadRef.current.style.opacity = smooth(t3 / 0.35).toFixed(3);
        s3StageRef.current.style.transform = `rotateX(${tx.toFixed(2)}deg) rotateY(${ty.toFixed(2)}deg)`;
        pCoreRef.current.style.transform = `translate3d(0, 10px, 0) scale(${lerp(1.12, 0.96, t3).toFixed(4)})`;
        pTLRef.current.style.opacity = smooth(t3 / 0.4).toFixed(3);
        pTLRef.current.style.transform = `translate3d(${(-dx * t3).toFixed(2)}vw, ${(-dy * t3 + 6).toFixed(2)}vh, 0) rotate(${(-2.2 * t3).toFixed(2)}deg) scale(${lerp(0.82, 1, t3).toFixed(3)})`;
        pTRRef.current.style.opacity = smooth(t3 / 0.4).toFixed(3);
        pTRRef.current.style.transform = `translate3d(${(dx * t3).toFixed(2)}vw, ${(-dy * t3 + 4).toFixed(2)}vh, 0) rotate(${(2.0 * t3).toFixed(2)}deg) scale(${lerp(0.82, 1, t3).toFixed(3)})`;
        pBLRef.current.style.opacity = smooth(t3 / 0.45).toFixed(3);
        pBLRef.current.style.transform = `translate3d(${(-dx * t3).toFixed(2)}vw, ${(dy * t3 + 6).toFixed(2)}vh, 0) rotate(${(1.8 * t3).toFixed(2)}deg) scale(${lerp(0.82, 1, t3).toFixed(3)})`;
        pBRRef.current.style.opacity = smooth(t3 / 0.45).toFixed(3);
        pBRRef.current.style.transform = `translate3d(${(dx * t3).toFixed(2)}vw, ${(dy * t3 + 5).toFixed(2)}vh, 0) rotate(${(-1.9 * t3).toFixed(2)}deg) scale(${lerp(0.82, 1, t3).toFixed(3)})`;
      }

      if (op4 > 0.01 && filmRailRef.current) {
        const t4 = clamp((p - 0.66) / 0.17, 0, 1);
        const travel = window.innerWidth <= 900 ? 250 : 88;
        filmRailRef.current.style.transform = `translate3d(${(-t4 * travel).toFixed(2)}vw, 0, 0)`;
        filmCardRefs.current.forEach((card, idx) => {
          if (!card) return;
          const centerPos = idx / (FILM_CARDS.length - 1);
          const dist = Math.abs(t4 - centerPos);
          const focus = smooth(1 - clamp(dist * 2.2, 0, 1));
          card.style.transform = `translate3d(0, ${(Math.sin(t4 * Math.PI * 1.5 + idx) * 8).toFixed(1)}px, 0) scale(${lerp(0.92, 1.04, focus).toFixed(3)})`;
          card.style.filter = `sepia(${lerp(0.32, 0, focus).toFixed(2)}) brightness(${lerp(0.94, 1, focus).toFixed(2)})`;
        });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', readScroll);
      window.removeEventListener('resize', readScroll);
      window.removeEventListener('pointermove', onPointerMove);
    };
  }, []);

  return (
    <div className={`fawn-sw-root ${is26 ? 'sw-is-26' : ''}`}>
      {/* Progress hairline */}
      <div className="sw-progress" aria-hidden="true">
        <span ref={progFillRef} />
      </div>

      {/* Atmospheric layers */}
      <div className="sw-atmos-glow" ref={atmosGlowRef} aria-hidden="true" />
      <div className="sw-atmos-grain" ref={atmosGrainRef} aria-hidden="true" />
      <div className="sw-motes" ref={motesRef} aria-hidden="true">
        {MOTE_X.map((x, idx) => (
          <span
            key={idx}
            className="fawn-mote"
            style={{
              left: `${x}vw`,
              top: `${(idx * 17 + 12) % 85}vh`,
              animationDuration: `${14 + (idx % 5) * 4}s`,
              animationDelay: `${-idx * 2.3}s`,
            }}
          />
        ))}
      </div>

      {/* Continuous silk thread SVG */}
      <svg
        className="sw-silk-svg"
        viewBox="0 0 1440 900"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          ref={silkPathRef}
          className="sw-silk-path"
          d="M -30 220 C 300 180, 420 520, 760 440 C 1100 360, 1080 180, 1460 280 C 1500 560, 1020 740, 620 680 C 260 620, 320 820, 740 820 C 1100 820, 1280 700, 1480 760"
        />
        <circle ref={silkDotRef} className="sw-silk-dot" r="3.2" cx="-30" cy="220" />
      </svg>

      {/* Topbar with morphing V7A/V7B logo + Skip to Store */}
      <header className="sw-topbar">
        <button
          type="button"
          onClick={() => jumpTo(0)}
          className="sw-brand"
          aria-label="Về đầu câu chuyện Fawn"
        >
          <span className="sw-brand-logos">
            <img
              className="l68"
              src="/images/fawn_logo_v7a_heritage_1968.jpg"
              alt="Fawn 1968"
            />
            <img
              className="l26"
              src="/images/fawn_logo_v7b_modern_2026.jpg"
              alt="Fawn 2026"
            />
          </span>
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.16em] sm:inline">
            {is26 ? '2026 · Flagship Tối Giản' : '1968 · Hồi Ức Báo In'}
          </span>
        </button>

        <Link
          href="/"
          className="sw-skip-btn font-mono text-[10px] uppercase tracking-[0.14em]"
        >
          Bỏ qua → Vào cửa hàng
        </Link>
      </header>

      {/* Fixed 5-Scene Stage */}
      <main className="sw-world">
        {/* Scene I: Fawn Atelier 1968 */}
        <section className="sw-scene sw-s1 is-live" ref={s1Ref}>
          <div className="sw-s1-head" ref={s1HeadRef}>
            <div className="flex justify-between font-mono text-[10px] uppercase tracking-[0.16em] text-crema">
              <span>SÀI GÒN · 1968 · ẤN BẢN MÙA XUÂN</span>
              <span className="hidden sm:inline">MỘT GIẤC MƠ XUYÊN HAI THỜI ĐẠI</span>
            </div>
            <h1 className="mt-1.5 pt-[0.12em] font-display text-[clamp(2.6rem,7vw,6rem)] font-medium italic leading-[0.98] tracking-[0.04em] text-roast">
              Fawn Atelier
            </h1>
          </div>

          <div className="sw-s1-frame" ref={s1FrameRef}>
            <img
              ref={s1ImgRef}
              src="/images/hero_1968_editorial.jpg"
              alt="Fawn 1968 Báo In"
            />
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'radial-gradient(circle at 50% 42%, transparent 38%, rgba(27,23,18,0.32) 100%)',
              }}
            />
          </div>

          <div className="sw-s1-foot" ref={s1FootRef}>
            <p className="m-0 max-w-[44ch] font-display text-[clamp(0.95rem,1.3vw,1.15rem)] italic text-roast">
              “Có những phom dáng sinh ra trên trang báo cũ, nhưng lại thở cùng ánh sáng của hôm
              nay.”
            </p>
            <span className="whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.18em] text-primary">
              Cuộn nhẹ để đi vào ký ức ↓
            </span>
          </div>

          <div className="sw-s1-verse" ref={s1VerseRef}>
            <small className="block font-mono text-[10px] uppercase tracking-[0.18em] text-primary">
              CHƯƠNG I · HỒI ỨC 1968
            </small>
            <h2 className="mt-2 pt-[0.12em] font-display text-[clamp(1.3rem,2.3vw,1.9rem)] font-medium italic leading-[1.28]">
              Giữa chiều Sài Gòn xưa, từng nếp vải lanh khẽ chạm vào ánh nắng nghiêng.
            </h2>
          </div>
        </section>

        {/* Scene II: Sunlit Soft-Edge Transition 1968 -> 2026 */}
        <section className="sw-scene sw-s2" ref={s2Ref}>
          <div className="sw-veil sw-veil-68">
            <img
              ref={s2Img68Ref}
              src="/images/look_trench_heritage.jpg"
              alt="Măng-tô di sản 1968"
            />
            <div className="sw-s2-copy sw-s2-copy-68" ref={s2Copy68Ref}>
              <span className="mb-3 inline-block font-mono text-[10px] uppercase tracking-[0.18em] text-primary">
                1968 · Mực In &amp; Giấy Ngà
              </span>
              <h2 className="pt-[0.14em] font-display text-[clamp(1.8rem,3.4vw,3rem)] font-medium italic leading-[1.18]">
                Nét xưa còn vương trên tà áo cũ.
              </h2>
              <p className="mt-3.5 font-body text-[15px] leading-[1.68] text-crema">
                Ánh phim trầm ấm lưu giữ sự dịu dàng, chuẩn mực của những buổi chiều may đo cổ
                điển.
              </p>
            </div>
          </div>

          <div className="sw-veil sw-veil-26" ref={s2Veil26Ref}>
            <img
              ref={s2Img26Ref}
              src="/images/look_trench_heritage.jpg"
              alt="Măng-tô màu vải thật 2026"
            />
            <div className="sw-s2-copy sw-s2-copy-26" ref={s2Copy26Ref}>
              <span className="mb-3 inline-block font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
                2026 · Chuyển Giao Ánh Sáng
              </span>
              <h2 className="pt-[0.14em] font-headline text-[clamp(1.8rem,3.4vw,3rem)] font-medium leading-[1.18] tracking-[-0.025em]">
                Lớp phim xưa tan ra, trả lại màu vải thật.
              </h2>
              <p className="mt-3.5 font-sans text-[15px] leading-[1.68] text-muted">
                Khi bước sang Flagship 2026, sắc lanh Bỉ 280gsm hiện lên trong trẻo — không bộ lọc,
                không khoảng cách.
              </p>
            </div>
          </div>

          <div className="sw-sun-seam" ref={sunSeamRef} aria-hidden="true" />
        </section>

        {/* Scene III: 5 Floating Polaroid Atelier Plates */}
        <section className="sw-scene sw-s3" ref={s3Ref}>
          <div
            ref={s3HeadRef}
            className="absolute left-1/2 top-[72px] z-15 w-[min(90vw,660px)] -translate-x-1/2 text-center"
          >
            <small className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted">
              CHƯƠNG III · CHẠM VÀO THỚ VẢI · 2026 ATELIER
            </small>
            <h2 className="mt-2 pt-[0.14em] font-display text-[clamp(1.6rem,3vw,2.5rem)] font-medium italic leading-[1.2] text-ink">
              Mỗi chi tiết nhỏ là một nhịp thở của thủ công.
            </h2>
          </div>

          <div className="sw-s3-stage" ref={s3StageRef}>
            <figure className="sw-plate sw-plate-sat" ref={pTLRef}>
              <img src="/images/blazer_fabric.jpg" alt="Thớ lanh Bỉ 280gsm" />
              <figcaption className="absolute bottom-2 left-2.5 right-2.5 flex justify-between font-mono text-[9.5px] uppercase tracking-[0.12em] text-muted">
                <span>01 · Thớ lanh</span>
                <span>280gsm</span>
              </figcaption>
            </figure>
            <figure className="sw-plate sw-plate-sat" ref={pTRRef}>
              <img src="/images/blazer_buttons.jpg" alt="Khuy sừng thủ công" />
              <figcaption className="absolute bottom-2 left-2.5 right-2.5 flex justify-between font-mono text-[9.5px] uppercase tracking-[0.12em] text-muted">
                <span>02 · Khuy sừng</span>
                <span>Thủ công</span>
              </figcaption>
            </figure>
            <figure className="sw-plate sw-plate-sat" ref={pBLRef}>
              <img src="/images/blazer_flatlay.jpg" alt="Trải phẳng sản phẩm" />
              <figcaption className="absolute bottom-2 left-2.5 right-2.5 flex justify-between font-mono text-[9.5px] uppercase tracking-[0.12em] text-muted">
                <span>03 · Nếp gấp</span>
                <span>Đối xứng</span>
              </figcaption>
            </figure>
            <figure className="sw-plate sw-plate-sat" ref={pBRRef}>
              <img src="/images/look_ivory_vest.jpg" alt="Phối lớp 2026" />
              <figcaption className="absolute bottom-2 left-2.5 right-2.5 flex justify-between font-mono text-[9.5px] uppercase tracking-[0.12em] text-muted">
                <span>04 · Phối lớp</span>
                <span>Flagship</span>
              </figcaption>
            </figure>
            <figure className="sw-plate sw-plate-core" ref={pCoreRef}>
              <img src="/images/blazer_front.jpg" alt="Blazer Fawn màu thật" />
              <figcaption className="absolute bottom-2 left-2.5 right-2.5 flex justify-between font-mono text-[9.5px] uppercase tracking-[0.12em] text-muted">
                <span>Fawn Blazer · Màu thật</span>
                <span className="tabular-price">2.450.000₫</span>
              </figcaption>
            </figure>
          </div>
        </section>

        {/* Scene IV: Warm Linen Filmstrip 1968 -> 2026 */}
        <section className="sw-scene sw-s4" ref={s4Ref}>
          <div className="absolute left-[clamp(20px,5vw,68px)] right-[clamp(20px,5vw,68px)] top-[74px] z-12 flex items-end justify-between gap-4">
            <div>
              <small className="block font-mono text-[10px] uppercase tracking-[0.2em] text-crema">
                CHƯƠNG IV · DÒNG CHẢY THỜI GIAN · LOOKBOOK 1968 — 2026
              </small>
              <h2 className="mt-2 pt-[0.12em] font-display text-[clamp(1.5rem,2.9vw,2.45rem)] font-medium italic leading-[1.18]">
                Năm lát cắt thanh lịch đi qua gần sáu thập kỷ.
              </h2>
            </div>
            <div className="border-b border-primary pb-1 font-display text-[clamp(2.2rem,4.8vw,4rem)] italic leading-none tabular-price text-roast">
              {displayYear}
            </div>
          </div>

          <div className="sw-film-wrap">
            <div className="sw-film-rail" ref={filmRailRef}>
              {FILM_CARDS.map((card, idx) => (
                <article
                  key={card.year}
                  ref={(el) => {
                    filmCardRefs.current[idx] = el;
                  }}
                  className="sw-film-card"
                >
                  <img src={card.img} alt={`${card.title} ${card.year}`} />
                  <div className="absolute bottom-2.5 left-3 right-3 flex items-baseline justify-between">
                    <strong className="font-display text-[15px] font-medium italic text-roast">
                      {card.title}
                    </strong>
                    <span className="font-mono text-[10px] tracking-[0.14em] tabular-price text-crema">
                      {card.year}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Scene V: 50/50 Split Curtains into Storefront */}
        <section className="sw-scene sw-s5" ref={s5Ref}>
          <Link href="/?era=1968" className="sw-curtain sw-curtain-68">
            <img
              className="sw-curtain-bg"
              src="/images/hero_1968_editorial.jpg"
              alt="1968 Báo In"
            />
            <div className="relative z-[6] max-w-[420px]">
              <img
                src="/images/fawn_logo_v7a_heritage_1968.jpg"
                alt="Logo Fawn 1968"
                className="mb-4 block h-[44px] w-[118px] border border-current object-cover"
              />
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] opacity-80">
                THẾ GIỚI 01 · HỒI ỨC SÀI GÒN
              </span>
              <h2 className="mt-2.5 pt-[0.12em] font-display text-[clamp(1.85rem,3.2vw,2.8rem)] font-semibold italic leading-[1.14]">
                1968 · Báo In
              </h2>
              <p className="mb-5 mt-3 font-body text-body-md opacity-85">
                Lật từng trang báo giấy ngà, lưu giữ nét cổ điển trầm ấm với phong bì lá thư gửi vào
                giỏ hàng.
              </p>
              <span className="inline-flex items-center gap-2.5 border border-primary bg-primary px-5 py-3 font-mono text-[10.5px] uppercase tracking-[0.16em] text-on-primary">
                Bước vào 1968 →
              </span>
            </div>
          </Link>

          <Link href="/?era=2026" className="sw-curtain sw-curtain-26">
            <img
              className="sw-curtain-bg"
              src="/images/hero_luxury_backdrop.jpg"
              alt="2026 Flagship"
            />
            <div className="relative z-[6] max-w-[420px]">
              <img
                src="/images/fawn_logo_v7b_modern_2026.jpg"
                alt="Logo Fawn 2026"
                className="mb-4 block h-[44px] w-[118px] border border-current object-cover"
              />
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] opacity-80">
                THẾ GIỚI 02 · QUIET LUXURY
              </span>
              <h2 className="mt-2.5 pt-[0.12em] font-headline text-[clamp(1.85rem,3.2vw,2.8rem)] font-medium leading-[1.14] tracking-[-0.025em]">
                2026 · Flagship
              </h2>
              <p className="mb-5 mt-3 font-sans text-body-md opacity-85">
                Không gian phòng trưng bày trắng trong trẻo, vòng xoay 3D 4 dáng mẫu và ánh sáng
                hiện đại.
              </p>
              <span className="inline-flex items-center gap-2.5 border border-ink bg-ink px-5 py-3 font-mono text-[10.5px] uppercase tracking-[0.16em] text-on-ink">
                Bước vào 2026 →
              </span>
            </div>
          </Link>
        </section>
      </main>

      {/* Bottom 5-Chapter Dock */}
      <nav className="sw-dock" aria-label="Điều hướng 5 chương">
        <span
          className={`flex items-center px-3.5 font-display text-[14px] italic tabular-price transition-colors ${
            is26 ? 'bg-ink text-on-ink' : 'bg-roast text-on-roast'
          }`}
        >
          {displayYear}
        </span>
        {CHAPTERS.map((ch) => {
          const active = activeChapter === ch.id;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => jumpTo(ch.id)}
              className={`whitespace-nowrap border-l border-ink/10 px-3.5 py-2.5 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors ${
                !ch.keepMobile ? 'sw-dock-hide-m' : ''
              } ${
                active
                  ? is26
                    ? 'bg-ink text-on-ink'
                    : 'bg-primary text-on-primary'
                  : 'text-roast hover:bg-ink/5'
              }`}
            >
              {ch.label}
            </button>
          );
        })}
      </nav>

      {/* Scroll track */}
      <div className="sw-track" id="top" />
    </div>
  );
}
