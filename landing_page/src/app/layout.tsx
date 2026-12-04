import type { Metadata, Viewport } from "next";
import { DM_Mono, Delius_Swash_Caps } from "next/font/google";

import { ErrorReporting } from "@/components/error-reporting";
import { SITE } from "@/lib/site";

import "./globals.css";

const delius = Delius_Swash_Caps({
  variable: "--font-delius",
  weight: "400",
  subsets: ["latin"],
  display: "swap",
});

const dmMono = DM_Mono({
  variable: "--font-dm-mono",
  weight: ["300", "400", "500"],
  style: ["normal", "italic"],
  subsets: ["latin"],
  display: "swap",
});

const ogImage = {
  url: "/og-image.webp",
  width: 1440,
  height: 1024,
  type: "image/webp",
  alt: "{RIP}: a haunted graveyard for abandoned open-source code",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: SITE.title,
  description: SITE.description,
  applicationName: SITE.name,
  openGraph: {
    type: "website",
    siteName: SITE.name,
    title: SITE.title,
    description: SITE.description,
    images: [ogImage],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE.title,
    description: SITE.description,
    images: [ogImage],
  },
};

export const viewport: Viewport = {
  themeColor: "#040618",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // data-loading is removed by the launch loader once the scene is ready.
    <html lang="en" data-loading="" suppressHydrationWarning className={`${delius.variable} ${dmMono.variable} antialiased`}>
      <body>
        <ErrorReporting />
        {children}
      </body>
    </html>
  );
}
