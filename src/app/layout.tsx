import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "DropLink — Create. Fund. Share. Distribute.",
    template: "%s · DropLink",
  },
  description:
    "DropLink turns a CKB reward pool into one shareable link for social giveaways, holder perks and community rewards. Fund a campaign once, set simple eligibility rules, and let Fiber Network pay every claimant.",
  icons: {
    icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 36 36'%3E%3Crect width='36' height='36' rx='10' fill='%2315161A'/%3E%3Cpath d='M18 11L9.6 22.6M18 11V24.2M18 11L26.4 22.6' stroke='%23C8F03C' stroke-width='1.7' stroke-linecap='round'/%3E%3Ccircle cx='18' cy='10.2' r='3.4' fill='%23C8F03C'/%3E%3Ccircle cx='9' cy='23.2' r='2.35' fill='%23fff'/%3E%3Ccircle cx='18' cy='24.6' r='2.35' fill='%23fff'/%3E%3Ccircle cx='27' cy='23.2' r='2.35' fill='%23fff'/%3E%3C/svg%3E",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={jakarta.variable}>
      <body className="font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
