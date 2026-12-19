import { useId, type ReactNode } from "react";
import { ChevronDown, Plus, Target, Trash2 } from "lucide-react";
import { Button, Input, Select } from "@/components/ui";
import { PlanSection } from "./plan-section";
import { ExecutionDate, RoutineScheduleFields } from "./routine-schedule";
import { completeTask, planDates, type PlanPerson, type PlanTask, type WeeklyPlan } from "./weekly-plan";

type Objective = WeeklyPlan["objectives"][number];
type ConfirmDelete = (title: string, description: string, remove: () => void) => void;

function newTask(start: string): PlanTask {
  return { id: crypto.randomUUID(), title: "", assignee: "", date: start };
}

function DeleteIcon({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button variant="ghost" size="icon" aria-label={label} title={label} onClick={onClick}
    className="size-9 text-danger hover:bg-[var(--red-soft)] hover:text-danger"><Trash2 size={16} /></Button>;
}

function TaskFields({ members, task, onChange, onDelete, dateField, children }: {
  members: (string | PlanPerson)[]; task: PlanTask; onChange: (task: PlanTask) => void; onDelete: () => void;
  dateField?: ReactNode; children?: ReactNode;
}) {
  const assigneeId = useId();
  return <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
    <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 ${dateField
      ? "sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" : "sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"}`}>
      <label className="col-start-1 row-start-1 grid min-w-0 gap-1 text-xs font-semibold text-slate-700">اسم المهمة
        <Input value={task.title} onChange={event => onChange({ ...task, title: event.target.value })} />
      </label>
      {dateField && <div className="col-span-2 min-w-0 sm:col-span-1">{dateField}</div>}
      <div className="col-span-2 grid min-w-0 gap-1 text-xs font-semibold text-slate-700 sm:col-span-1">
        <label htmlFor={assigneeId}>المنفذ</label>
        <Select id={assigneeId} value={task.assignee} onChange={event => onChange({ ...task, assignee: event.target.value })}>
          <option value="" disabled>اختر المنفذ</option>
          {members.map(person => typeof person === "string" ? <option key={person}>{person}</option> : <option key={person.id} value={person.id}>{person.name}</option>)}
        </Select>
      </div>
      <div className="col-start-2 row-start-1 self-end sm:col-start-auto sm:row-start-auto"><DeleteIcon label="حذف المهمة" onClick={onDelete} /></div>
    </div>
    {children}
  </div>;
}

function ObjectiveEditor({ goal, index, members, owners, dates, onChange, onDelete, confirmDelete }: {
  goal: Objective; index: number; owners?: PlanPerson[]; members: (string | PlanPerson)[]; dates: string[];
  onChange: (goal: Objective) => void; onDelete: () => void; confirmDelete: ConfirmDelete;
}) {
  function updateTask(value: PlanTask) {
    onChange({ ...goal, tasks: goal.tasks.map(task => task.id === value.id ? value : task) });
  }
  return <details open className="group overflow-hidden rounded-xl border border-slate-200">
    <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 bg-[var(--blue-soft)] px-3 py-2 text-sm font-bold text-navy">
      <Target size={16} className="shrink-0" /><span className="min-w-0 break-words">{goal.title.trim() || `الهدف ${index + 1}`}</span>
      <small className="ms-auto shrink-0">{goal.tasks.filter(task => completeTask(task, dates)).length} مهام</small>
      <ChevronDown size={16} className="shrink-0 rotate-90 group-open:rotate-0" />
    </summary>
    <div className="space-y-3 p-3">
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 grow gap-1 text-xs font-semibold text-slate-700">اسم الهدف {index + 1}
          <Input value={goal.title} onChange={event => onChange({ ...goal, title: event.target.value })} />
        </label>
        {owners && <label className="grid min-w-0 grow gap-1 text-xs font-semibold text-slate-700">مسؤول الهدف
          <Select value={goal.ownerId ?? ""} onChange={event => onChange({ ...goal, ownerId: event.target.value })}>
            <option value="">اختر المسؤول</option>{owners.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </Select></label>}
        <DeleteIcon label="حذف الهدف" onClick={onDelete} />
      </div>
      {goal.tasks.map(task => <TaskFields key={task.id} task={task} members={members} onChange={updateTask}
        dateField={<ExecutionDate dates={dates} value={task.date} onChange={date => updateTask({ ...task, date })} />}
        onDelete={() => confirmDelete("حذف المهمة", "ستُحذف هذه المهمة من الهدف.",
          () => onChange({ ...goal, tasks: goal.tasks.filter(item => item.id !== task.id) }))} />)}
      <Button size="sm" variant="outline" onClick={() => onChange({ ...goal, tasks: [...goal.tasks, newTask(dates[0])] })}>إضافة مهمة للهدف</Button>
    </div>
  </details>;
}

export function PlanEditor({ plan, members, owners, onChange, confirmDelete }: {
  plan: WeeklyPlan; owners?: PlanPerson[]; members: (string | PlanPerson)[]; onChange: (plan: WeeklyPlan) => void; confirmDelete: ConfirmDelete;
}) {
  const dates = planDates(plan.start);
  function updateRoutine(updated: WeeklyPlan["routines"][number]) {
    onChange({ ...plan, routines: plan.routines.map(task => task.id === updated.id ? updated : task) });
  }
  return <div className="space-y-4">
    <PlanSection kind="objectives" empty={!plan.objectives.length} action={
      <Button variant="outline" size="sm" leadingIcon={<Plus size={15} />} onClick={() => onChange({
        ...plan, objectives: [...plan.objectives, { id: crypto.randomUUID(), title: "", tasks: [] }],
      })}>إضافة هدف</Button>}>
      {plan.objectives.map((goal, index) => <ObjectiveEditor key={goal.id} goal={goal} index={index} dates={dates} members={members} owners={owners}
        onChange={value => onChange({ ...plan, objectives: plan.objectives.map(item => item.id === value.id ? value : item) })}
        confirmDelete={confirmDelete} onDelete={() => confirmDelete("حذف الهدف",
          goal.tasks.length ? "سيُحذف الهدف وجميع مهامه من المسودة." : "سيُحذف هذا الهدف من المسودة.",
          () => onChange({ ...plan, objectives: plan.objectives.filter(item => item.id !== goal.id) }))} />)}
    </PlanSection>
    <PlanSection kind="routines" empty={!plan.routines.length} action={
      <Button size="sm" variant="outline" leadingIcon={<Plus size={15} />} onClick={() => onChange({
        ...plan, routines: [...plan.routines, { ...newTask(plan.start), schedule: { mode: "single" } }],
      })}>إضافة مهمة روتينية</Button>}>
      {plan.routines.map(task => <TaskFields members={members} key={task.id} task={task}
        onChange={updated => updateRoutine({ ...task, ...updated })}
        onDelete={() => confirmDelete("حذف المهمة الروتينية", "ستُحذف هذه المهمة من روتين الأسبوع.",
          () => onChange({ ...plan, routines: plan.routines.filter(item => item.id !== task.id) }))}>
        <RoutineScheduleFields task={task} dates={dates} onChange={updateRoutine} />
      </TaskFields>)}
    </PlanSection>
  </div>;
}
