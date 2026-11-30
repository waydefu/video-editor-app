import { useEffect, useRef } from "react";

/**
 * True while the owning component is mounted. StrictMode runs mount, cleanup, mount;
 * the effect re-arms the flag so it is not left false after the simulated unmount.
 */
export function useMountedRef() {
  const mountedRef = useRef(true);
  useEffect(() => {
    // StrictMode runs mount, cleanup, mount; re-arm the flag so it is not left false.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  return mountedRef;
}
