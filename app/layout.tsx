import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HORTE · Estate Manager",
  description: "Hippos of the River Tea Estate — people, harvests, payroll and cash in one place.",
  icons: {
    icon: "/horte-icon.png",
    shortcut: "/horte-icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
