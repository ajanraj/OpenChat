import { createFileRoute } from "@tanstack/react-router";

import { ScheduledTasksPage } from "@/components/scheduled-tasks/scheduled-tasks-page";
import { useRequireSignedIn } from "@/hooks/use-require-signed-in";

const TasksPage = () => {
  const isSignedIn = useRequireSignedIn();
  if (!isSignedIn) {
    return null;
  }

  return <ScheduledTasksPage />;
};

export const Route = createFileRoute("/tasks")({
  component: TasksPage,
});
