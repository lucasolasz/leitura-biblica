"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Headphones } from "lucide-react";

export function NavTabs() {
  const pathname = usePathname();
  const isLectures = pathname?.startsWith("/palestras");

  return (
    <nav
      aria-label="Seções do aplicativo"
      className="inline-flex items-center p-1 bg-neutral-100 rounded-xl border border-neutral-200/80"
    >
      <Link
        href="/"
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
          !isLectures
            ? "bg-white text-neutral-900 shadow-sm"
            : "text-neutral-500 hover:text-neutral-800"
        }`}
      >
        <BookOpen size={15} />
        <span>Leitura</span>
      </Link>
      <Link
        href="/palestras"
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
          isLectures
            ? "bg-white text-neutral-900 shadow-sm"
            : "text-neutral-500 hover:text-neutral-800"
        }`}
      >
        <Headphones size={15} />
        <span>Palestras</span>
      </Link>
    </nav>
  );
}
