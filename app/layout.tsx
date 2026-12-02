import type { Metadata, Viewport } from "next";
import { Cinzel, Cormorant_Garamond, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import "./ui.css";

// Display: Cinzel, set uppercase and tracked. Italic: Cormorant Garamond for ledes and role lines.
// Body: Plus Jakarta Sans with tabular figures for timers and scores. Fallbacks live in globals.css.
const display = Cinzel({ weight: ["500", "600", "700"], subsets: ["latin"], variable: "--f-display-src", display: "swap" });
const italic = Cormorant_Garamond({ weight: ["500", "600"], style: ["italic"], subsets: ["latin"], variable: "--f-italic-src", display: "swap" });
const body = Plus_Jakarta_Sans({ weight: ["400", "500", "600", "700", "800"], subsets: ["latin"], variable: "--f-body-src", display: "swap" });

export const metadata: Metadata = {
  title: "Traitors",
  description: "A party game of Traitors for your living room. Every guest on their own phone, the room on one TV.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0b0a09" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${italic.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
