"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Checkbox, FormField, Input, Select } from "@/components/ui";
import { useData } from "@/data/providers/context";
import { ROLE_LABELS, type UserRole } from "@/types";
import { usePlatformSeasonsPolicy, type PlatformSeasonsPolicy } from "./platform-policy";
import { delegationRoles, type DelegateUser, type Grant, type PolicyChange } from "./policy";

export function PlatformSeasonsSettings() {
  const controls = usePlatformSeasonsPolicy();
  const { currentUser } = useData();
  if (!currentUser?.isActive || currentUser.role !== "super_admin") return null;
  return <Card id="seasons-settings" className="mt-5">
    <CardHeader><CardTitle>المواسم</CardTitle></CardHeader>
    <CardContent>{controls ? <SettingsControls key={controls.ownerKey} controls={controls}/> :
      <p role="status" className="text-sm text-slate-600">إعدادات المواسم غير متاحة حاليًا.</p>}
    </CardContent>
  </Card>;
}

function SettingsControls({ controls }: { controls: PlatformSeasonsPolicy }) {
  const { settings, searchUsers } = controls;
  const [role, setRole] = useState("");
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<{ query: string; users: DelegateUser[]; failed?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!query.trim()) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      searchUsers(query.trim(), request.signal).then(users => {
        if (!request.signal.aborted) setMatches({ query, users });
      }).catch(() => { if (!request.signal.aborted) setMatches({ query, users: [], failed: true }); });
    }, 180);
    return () => { clearTimeout(timer); request.abort(); };
  }, [query, searchUsers]);

  async function change(action: PolicyChange) {
    if (pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true); setError("");
    try {
      await controls.change(action, request.signal);
      if (!request.signal.aborted && "grant" in action && action.add) { setQuery(""); setRole(""); }
    } catch {
      if (!request.signal.aborted) setError("تعذّر تحديث إعدادات المواسم. أعد المحاولة.");
    } finally {
      if (!request.signal.aborted) { pending.current = null; setBusy(false); }
    }
  }
  const granted = (kind: Grant["kind"], value: string) => settings.grants.some(g => g.kind === kind && g.value === value);
  const results = matches?.query === query ? matches : null;
  return <div className="grid gap-5">
    <Checkbox label="تفعيل المواسم" description="يعرض المواسم للجمهور المحدد ويتيح إدارتها لمدير المنصة والمفوّضين."
      checked={settings.enabled} disabled={busy} onChange={e => void change({ enabled: e.target.checked })}/>
    <div className="grid gap-5 md:grid-cols-2">
      <div className="space-y-2">
        <FormField label="تفويض دور"><Select aria-label="تفويض دور" value={role} onChange={e => setRole(e.target.value)}>
          <option value="">اختر الدور</option>
          {delegationRoles.filter(r => !granted("role", r)).map(r => <option value={r} key={r}>{ROLE_LABELS[r]}</option>)}
        </Select></FormField>
        <Button size="sm" variant="outline" disabled={!role || busy || granted("role", role)}
          onClick={() => void change({ grant: { kind: "role", value: role }, add: true })}>إضافة تفويض الدور</Button>
      </div>
      <div className="space-y-2">
        <FormField label="تفويض شخص"><Input aria-label="البحث عن مستخدم" type="search" placeholder="ابحث بالاسم أو اسم المستخدم"
          value={query} onChange={e => setQuery(e.target.value)}/></FormField>
        {query.trim() && (!results ? <p role="status">جارٍ البحث…</p> : results.failed ? <p role="alert">تعذّر البحث عن المستخدمين.</p> :
          !results.users.length ? <p role="status">لا توجد حسابات مطابقة.</p> :
          <ul className="max-h-52 space-y-2 overflow-auto">{results.users.map(u => <li key={u.id} className="flex items-center justify-between gap-3">
            <span className="text-sm">{u.fullName} · {ROLE_LABELS[u.role]}</span>
            <Button size="sm" variant="outline" aria-label={"تفويض " + u.fullName} disabled={busy || granted("user", u.id)}
              onClick={() => void change({ grant: { kind: "user", value: u.id }, add: true })}>{granted("user", u.id) ? "مفوّض" : "تفويض"}</Button>
          </li>)}</ul>)}
      </div>
    </div>
    <div><h3 className="mb-2 text-sm font-bold text-navy">التفويضات الحالية</h3>
      {settings.grants.length ? <ul className="divide-y divide-slate-100">{settings.grants.map(grant => {
        const label = grant.kind === "role" ? ROLE_LABELS[grant.value as UserRole] : controls.labels.get(grant.value) ?? grant.value;
        return <li key={grant.kind + grant.value} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span>{label}</span><Button size="sm" variant="ghost" disabled={busy} aria-label={"سحب تفويض " + label}
            onClick={() => void change({ grant, add: false })}>سحب التفويض</Button>
        </li>;
      })}</ul> : <p className="text-sm text-slate-500">لا توجد تفويضات.</p>}
    </div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </div>;
}
