import { useLayoutEffect, useRef } from "react";

/** A multi-step UI operation must not issue another IPC after its workspace
 * is replaced or unmounted. App also unmounts project views on generation
 * changes, including a reopen of the same project ID. */
export function useProjectOperationLifetime(projectId: string): () => () => boolean {
  const lifetime = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    const owner = {};
    lifetime.current = owner;
    return () => {
      if (lifetime.current === owner) lifetime.current = undefined;
    };
  }, [projectId]);
  return () => {
    const owner = lifetime.current;
    return () => owner !== undefined && lifetime.current === owner;
  };
}
