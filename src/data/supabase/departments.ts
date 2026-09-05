import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";

import type {
  CreateDepartmentInput,
  Department,
  UpdateDepartmentInput,
} from "../../types";
import type {
  Database,
  DepartmentInsert,
  DepartmentUpdate,
} from "./database";
import { mapDepartmentRow } from "./mappers";

type QueryResult<T> = {
  data: T | null;
  error: PostgrestError | null;
};

export interface SupabaseDepartmentDependencies {
  client: SupabaseClient<Database>;
  requireData: <T>(operation: string, response: QueryResult<T>) => T;
  mapError: (operation: string, error: PostgrestError) => Error;
  createNotFoundError: (operation: string, entity: string) => Error;
  createValidationError: (operation: string, message: string) => Error;
  nonEmpty: (value: string, field: string) => string;
}

export interface SupabaseDepartmentOperations {
  getDepartment(id: string): Promise<Department>;
  createDepartment(input: CreateDepartmentInput): Promise<Department>;
  updateDepartment(id: string, input: UpdateDepartmentInput): Promise<Department>;
  setDepartmentActive(id: string, isActive: boolean): Promise<Department>;
  reorderDepartments(orderedIds: readonly string[]): Promise<Department[]>;
}

function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function generatedSlug(): string {
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `department-${suffix}`;
}

export function createSupabaseDepartmentOperations({
  client,
  requireData,
  mapError,
  createNotFoundError,
  createValidationError,
  nonEmpty,
}: SupabaseDepartmentDependencies): SupabaseDepartmentOperations {
  async function getDepartment(id: string): Promise<Department> {
    const response = await client
      .from("departments")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (response.error) throw mapError("get-department", response.error);
    if (!response.data) throw createNotFoundError("get-department", "القسم");
    return mapDepartmentRow(response.data);
  }

  async function createDepartment(input: CreateDepartmentInput): Promise<Department> {
    const name = nonEmpty(input.name, "اسم القسم");
    const requestedSlug = input.slug === undefined ? slugify(name) : slugify(input.slug);
    if (input.slug !== undefined && !requestedSlug) {
      throw createValidationError("create-department", "المعرّف المختصر غير صالح.");
    }

    let displayOrder = input.displayOrder;
    if (displayOrder === undefined) {
      const last = await client
        .from("departments")
        .select("display_order")
        .order("display_order", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (last.error) throw mapError("get-department-order", last.error);
      displayOrder = (last.data?.display_order ?? 0) + 1;
    }

    const payload: DepartmentInsert = {
      name,
      slug: requestedSlug || generatedSlug(),
      description: input.description?.trim() || null,
      color: input.color ?? null,
      supervision_mode: input.supervisionMode ?? "single",
      is_active: input.isActive ?? true,
      display_order: displayOrder,
    };
    const response = await client
      .from("departments")
      .insert(payload)
      .select("*")
      .single();
    return mapDepartmentRow(requireData("create-department", response));
  }

  async function updateDepartment(
    id: string,
    input: UpdateDepartmentInput,
  ): Promise<Department> {
    const payload: DepartmentUpdate = {};
    if (input.name !== undefined) payload.name = nonEmpty(input.name, "اسم القسم");
    if (input.slug !== undefined) {
      payload.slug = slugify(input.slug);
      if (!payload.slug) {
        throw createValidationError("update-department", "المعرّف المختصر غير صالح.");
      }
    }
    if (input.description !== undefined) payload.description = input.description.trim() || null;
    if (input.color !== undefined) payload.color = input.color || null;
    if (input.supervisionMode !== undefined) payload.supervision_mode = input.supervisionMode;
    if (input.isActive !== undefined) payload.is_active = input.isActive;
    if (input.displayOrder !== undefined) payload.display_order = input.displayOrder;

    if (Object.keys(payload).length === 0) return getDepartment(id);
    const response = await client
      .from("departments")
      .update(payload)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (response.error) throw mapError("update-department", response.error);
    if (!response.data) throw createNotFoundError("update-department", "القسم");
    return mapDepartmentRow(response.data);
  }

  function setDepartmentActive(id: string, isActive: boolean): Promise<Department> {
    return updateDepartment(id, { isActive });
  }

  async function reorderDepartments(orderedIds: readonly string[]): Promise<Department[]> {
    if (new Set(orderedIds).size !== orderedIds.length) {
      throw createValidationError("reorder-departments", "ترتيب الأقسام يحتوي على تكرار.");
    }
    const response = await client.from("departments").select("*").order("display_order");
    const rows = requireData("load-departments-for-order", response);
    const known = new Set(rows.map((row) => row.id));
    if (orderedIds.some((id) => !known.has(id))) {
      throw createValidationError("reorder-departments", "ترتيب الأقسام غير صالح.");
    }
    const finalIds = [
      ...orderedIds,
      ...rows.map((row) => row.id).filter((id) => !orderedIds.includes(id)),
    ];
    const updates = await Promise.all(
      finalIds.map((id, index) =>
        client.from("departments").update({ display_order: index + 1 }).eq("id", id),
      ),
    );
    const failed = updates.find((item) => item.error);
    if (failed?.error) {
      await Promise.all(
        rows.map((row) =>
          client
            .from("departments")
            .update({ display_order: row.display_order })
            .eq("id", row.id),
        ),
      );
      throw mapError("reorder-departments", failed.error);
    }
    const reloaded = await client.from("departments").select("*").order("display_order");
    return requireData("reload-departments", reloaded).map(mapDepartmentRow);
  }

  return {
    getDepartment,
    createDepartment,
    updateDepartment,
    setDepartmentActive,
    reorderDepartments,
  };
}
