import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Pretendard Variable", "Pretendard", "-apple-system", "system-ui", "sans-serif"],
      },
      colors: {
        ink: {
          950: "#000E30",
          900: "#001647",
          DEFAULT: "#012060",
          800: "#0A2B70",
          700: "#243F7C",
          500: "#4B5873",
          400: "#6A768F",
          300: "#97A1B7",
          200: "#CAD2E1",
          100: "#E2E7F1",
          50: "#F0F3FA",
        },
        paper: "#F0F3FA",
        // 이름은 예전 그대로 'mint'지만 색은 파랑 계열(남색·노랑 팔레트의 보조 강조색)
        mint: {
          DEFAULT: "#2372D9",
          700: "#1A55A6",
          600: "#1F64C2",
          400: "#4C95EC",
          300: "#A3CDFA",
          100: "#DCE9FA",
          50: "#EEF4FC",
        },
        // 핵심 강조 노랑: 남색 바탕 위 글자·숫자, 노랑 바탕엔 남색 글자
        gold: { DEFAULT: "#FED500", 600: "#E5BF00", 300: "#FFE566", 100: "#FFF3BF", 50: "#FFF9E0" },
        sky: { DEFAULT: "#59ACF8", 400: "#7DBEFA", 300: "#B3D8FC", 100: "#E2EEFA" },
        amber: { DEFAULT: "#F0A63A", 100: "#FDF0DA" },
        coral: { DEFAULT: "#EF5A43", 100: "#FDE4DF" },
      },
      boxShadow: {
        card: "0 1px 2px rgba(1,32,96,.04), 0 12px 32px -16px rgba(1,32,96,.14)",
        lift: "0 2px 4px rgba(1,32,96,.04), 0 24px 48px -20px rgba(1,32,96,.28)",
        glow: "0 0 0 1px rgba(254,213,0,.35), 0 16px 48px -12px rgba(1,32,96,.35)",
      },
      borderRadius: { "4xl": "2rem" },
      keyframes: {
        float: { "0%,100%": { transform: "translateY(0)" }, "50%": { transform: "translateY(-8px)" } },
        marquee: { from: { transform: "translate3d(0,0,0)" }, to: { transform: "translate3d(-50%,0,0)" } },
        "fade-up": { from: { opacity: "0", transform: "translateY(12px)" }, to: { opacity: "1", transform: "none" } },
        "loading-slide": { from: { transform: "translateX(-100%)" }, to: { transform: "translateX(250%)" } },
      },
      animation: {
        float: "float 6s ease-in-out infinite",
        "float-slow": "float 8s ease-in-out infinite",
        marquee: "marquee 40s linear infinite",
        "fade-up": "fade-up .7s ease-out both",
        "loading-slide": "loading-slide 1.2s ease-in-out infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
