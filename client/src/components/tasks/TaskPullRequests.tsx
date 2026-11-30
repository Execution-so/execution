import { useTaskPullRequests } from "@/hooks/use-tasks";
import { tasksCopy as copy } from "@/lib/copy/tasks";

export function TaskPullRequests({ taskKey }: { taskKey: string }) {
  const { data } = useTaskPullRequests(taskKey);
  return (
    <section aria-labelledby="task-prs" className="flex flex-col gap-2">
      <h2 id="task-prs" className="label">
        {copy.pullRequests.title}
      </h2>
      {data && data.total === 0 && <p className="caption">{copy.pullRequests.empty}</p>}
      <ul className="flex flex-col gap-1">
        {(data?.items ?? []).map((pr) => (
          <li key={pr.id} className="flex items-baseline gap-2">
            <a href={`https://github.com/${pr.repoFullName}/pull/${pr.number}`} target="_blank" rel="noreferrer" className="mono underline">
              #{pr.number} {copy.pullRequests.state[pr.state]}
            </a>
            <span className="truncate">{pr.title}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
