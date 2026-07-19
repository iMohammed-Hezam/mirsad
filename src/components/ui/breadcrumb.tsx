import * as React from "react";
import { ChevronLeft, Home } from "lucide-react";

import { cn } from "./utils";

export interface BreadcrumbItem {
  label: React.ReactNode;
  href?: string;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
}

export interface BreadcrumbProps extends React.HTMLAttributes<HTMLElement> {
  items: readonly BreadcrumbItem[];
  homeHref?: string;
  homeLabel?: string;
  showHome?: boolean;
}

export function Breadcrumb({
  items,
  homeHref = "/",
  homeLabel = "الرئيسية",
  showHome = true,
  className,
  ...props
}: BreadcrumbProps) {
  const allItems: BreadcrumbItem[] = showHome
    ? [{ label: homeLabel, href: homeHref }, ...items]
    : [...items];

  return (
    <nav
      aria-label="مسار التنقل"
      className={cn("overflow-x-auto", className)}
      {...props}
    >
      <ol className="flex min-w-max items-center gap-1 text-sm text-slate-500">
        {allItems.map((item, index) => {
          const isCurrent = index === allItems.length - 1;
          return (
            <React.Fragment key={`${index}-${String(item.href ?? "current")}`}>
              {index > 0 ? (
                <ChevronLeft className="size-4 text-slate-300" aria-hidden="true" />
              ) : null}
              <li>
                {item.href && !isCurrent ? (
                  <a
                    href={item.href}
                    onClick={item.onClick}
                    className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 transition hover:bg-slate-100 hover:text-[#2F80ED] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F80ED]/30"
                  >
                    {index === 0 && showHome ? (
                      <Home className="size-3.5" aria-hidden="true" />
                    ) : null}
                    {item.label}
                  </a>
                ) : (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 px-1.5 py-1",
                      isCurrent && "font-semibold text-[#123F5D]",
                    )}
                    aria-current={isCurrent ? "page" : undefined}
                  >
                    {index === 0 && showHome ? (
                      <Home className="size-3.5" aria-hidden="true" />
                    ) : null}
                    {item.label}
                  </span>
                )}
              </li>
            </React.Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
