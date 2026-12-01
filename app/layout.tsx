import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Invoice to Inventory", description: "Draft Square inventory updates from supplier invoices, with owner approval." };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <a href="/" className="brand">
            Invoice to Inventory
          </a>
          <span className="sandbox">Square sandbox</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
