import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

export function useVideoStudioRoute(id: string) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  function setOpen(open: boolean) {
    if (!open && location.state?.videoStudioEntry === id) {
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    if (open) next.set("videoEditor", id);
    else next.delete("videoEditor");
    setParams(next, {
      replace: !open,
      preventScrollReset: true,
      state: { ...location.state, videoStudioEntry: open ? id : undefined },
    });
  }
  return [params.get("videoEditor") === id, setOpen] as const;
}
