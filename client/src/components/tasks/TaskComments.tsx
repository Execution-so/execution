import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/tasks/Field";
import { useAddTaskComment, useDeleteTaskComment, useTaskComments } from "@/hooks/use-tasks";
import { tasksCopy as copy } from "@/lib/copy/tasks";

export function TaskComments({
  taskKey,
  userId,
  canEdit,
  isAdmin,
  memberName,
}: {
  taskKey: string;
  userId: string;
  canEdit: boolean;
  isAdmin: boolean;
  memberName: (id: string | null) => string | undefined;
}) {
  const { data, isLoading } = useTaskComments(taskKey);
  const add = useAddTaskComment(taskKey);
  const remove = useDeleteTaskComment(taskKey);
  const [draft, setDraft] = useState("");
  const [failed, setFailed] = useState(false);

  function post(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || add.isPending) return;
    setFailed(false);
    add.mutateAsync(body).then(() => setDraft(""), () => setFailed(true));
  }

  return (
    <section aria-labelledby="task-comments" className="flex flex-col gap-3">
      <h2 id="task-comments" className="label">
        {copy.comments.title}
      </h2>
      {isLoading && <div className="skel h-10" aria-busy="true" />}
      {data && data.items.length === 0 && <p className="caption">{copy.comments.empty}</p>}
      <ul className="flex flex-col gap-3">
        {(data?.items ?? []).map((c) => (
          <li key={c.id} className="card flex flex-col gap-1 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{memberName(c.authorId) ?? copy.comments.unknownAuthor}</span>
              <span className="caption">{new Date(c.createdAt).toLocaleDateString()}</span>
            </div>
            <p className="whitespace-pre-wrap">{c.body}</p>
            {canEdit && (c.authorId === userId || isAdmin) && (
              <button
                type="button"
                className="btn btn-line btn-sm self-start"
                onClick={() => remove.mutate(c.id, { onError: () => toast.error(copy.comments.deleteFailed) })}
              >
                {copy.comments.delete}
              </button>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form onSubmit={post} className="flex flex-col gap-2">
          <Field label={copy.comments.label}>
            {(id) => <textarea id={id} className="input min-h-20" maxLength={10000} value={draft} onChange={(e) => setDraft(e.target.value)} />}
          </Field>
          {failed && <p className="alert-drift">{copy.comments.failed}</p>}
          <button type="submit" className="btn btn-ink self-start" aria-busy={add.isPending} disabled={add.isPending || !draft.trim()}>
            {copy.comments.post}
          </button>
        </form>
      )}
    </section>
  );
}
