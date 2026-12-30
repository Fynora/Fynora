import { useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

/**
 * Which row of a list is open, kept in the address (`?<param>=<id>`), so refresh and Back work. Below the
 * wide layout, opening one adds a step to the history and closing steps back over it.
 */
export function useChosenInAddress(param: string, wide: boolean) {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const inAddress = params.get(param);
  /** Marks a history entry this page added, so closing can step back over it. */
  const openedHere = (location.state as { openedHere?: boolean } | null)?.openedHere === true;

  const setAddress = useCallback((id: string | null, how: { replace: boolean; openedHere: boolean }) => {
    const next = new URLSearchParams(params);
    if (id) next.set(param, id); else next.delete(param);
    void navigate({ search: next.toString() }, { replace: how.replace, state: how.openedHere ? { openedHere: true } : null });
  }, [navigate, param, params]);

  const choose = useCallback((id: string) => {
    if (id === inAddress) return;
    const isOpen = inAddress !== null || wide;
    setAddress(id, { replace: isOpen, openedHere: isOpen ? openedHere : true });
  }, [inAddress, openedHere, setAddress, wide]);

  const close = useCallback(() => {
    if (inAddress === null) return;
    if (openedHere) void navigate(-1);
    else setAddress(null, { replace: true, openedHere: false });
  }, [inAddress, navigate, openedHere, setAddress]);

  return { inAddress, choose, close };
}
