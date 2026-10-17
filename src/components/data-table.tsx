"use client";

import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type OnChangeFn,
  type SortingState,
  type Updater,
  useReactTable,
} from "@tanstack/react-table";
import { ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

interface DataTableProps<TData> {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  emptyMessage?: string;
  pageSize?: number;
  className?: string;
  controlledPagination?: {
    page: number;
    pageCount: number;
    total: number;
    onPageChange: (page: number) => void;
  };
  controlledSorting?: {
    state: SortingState;
    onChange: (sorting: SortingState) => void;
  };
}

function resolveUpdater<T>(updater: Updater<T>, current: T): T {
  return typeof updater === "function"
    ? (updater as (value: T) => T)(current)
    : updater;
}

export function DataTable<TData>({
  columns,
  data,
  emptyMessage = "لا توجد بيانات مطابقة للفلاتر الحالية",
  pageSize = 8,
  className,
  controlledPagination,
  controlledSorting,
}: DataTableProps<TData>) {
  const [localSorting, setLocalSorting] = useState<SortingState>([]);
  const sorting = controlledSorting?.state ?? localSorting;
  const onSortingChange: OnChangeFn<SortingState> = (updater) => {
    const next = resolveUpdater(updater, sorting);
    if (controlledSorting) controlledSorting.onChange(next);
    else setLocalSorting(next);
  };
  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange,
    manualSorting: Boolean(controlledSorting),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: controlledPagination ? undefined : getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
  });

  const showPagination = controlledPagination
    ? controlledPagination.pageCount > 1
    : data.length > pageSize;
  const displayedPage = controlledPagination?.page ?? table.getState().pagination.pageIndex + 1;
  const displayedPageCount = controlledPagination?.pageCount ?? table.getPageCount();

  return (
    <div className={cn("overflow-hidden rounded-2xl border border-slate-200 bg-white", className)}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-right text-sm">
          <thead className="bg-slate-50 text-xs font-bold text-slate-600">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <th key={header.id} className="whitespace-nowrap border-b border-slate-200 px-4 py-3.5">
                    {header.isPlaceholder ? null : header.column.getCanSort() ? (
                      <button
                        className="focus-ring inline-flex items-center gap-1.5 rounded-md"
                        onClick={header.column.getToggleSortingHandler()}
                        type="button"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        <ChevronsUpDown className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length ? (
              table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="transition-colors hover:bg-slate-50/80">
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="border-b border-slate-100 px-4 py-3.5 align-middle last:border-b-0">
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="px-6 py-14 text-center text-slate-500">
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {showPagination ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          <span>
            صفحة {displayedPage} من {displayedPageCount}
            {controlledPagination ? ` · ${controlledPagination.total} مهمة` : ""}
          </span>
          <div className="flex items-center gap-2" dir="ltr">
            <button
              aria-label="الصفحة السابقة"
              className="focus-ring rounded-lg border border-slate-200 p-2 text-slate-600 disabled:cursor-not-allowed disabled:opacity-35"
              disabled={controlledPagination
                ? controlledPagination.page <= 1
                : !table.getCanPreviousPage()}
              onClick={() => {
                if (controlledPagination) {
                  controlledPagination.onPageChange(controlledPagination.page - 1);
                } else {
                  table.previousPage();
                }
              }}
              type="button"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              aria-label="الصفحة التالية"
              className="focus-ring rounded-lg border border-slate-200 p-2 text-slate-600 disabled:cursor-not-allowed disabled:opacity-35"
              disabled={controlledPagination
                ? controlledPagination.page >= controlledPagination.pageCount
                : !table.getCanNextPage()}
              onClick={() => {
                if (controlledPagination) {
                  controlledPagination.onPageChange(controlledPagination.page + 1);
                } else {
                  table.nextPage();
                }
              }}
              type="button"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
