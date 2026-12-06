import { useState } from "react";
import { BrandLogo } from "../../shared/ui/BrandLogo";
import { getSupabaseBrowserClient } from "../../shared/api/supabase";
import "./partnerRights.css";

export default function PartnerRights() {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function accept() {
    if (!checked || busy) return;
    setBusy(true);
    setError(false);
    try {
      const client = getSupabaseBrowserClient();
      if (!client) throw new Error();
      const result = await client.auth.updateUser({
        data: { material_rights_version: "rights-v1", material_rights_at: new Date().toISOString() },
      });
      if (result.error) throw result.error;
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="rights-page">
      <div className="rights-brand"><BrandLogo decorative /><BrandLogo variant="wordmark" /></div>
      <section className="rights-card" aria-labelledby="rights-title">
        <h1 id="rights-title">Фото и видео для ваших работ</h1>
        <p>Перед первой загрузкой подтвердите, что у вас есть разрешение на использование материалов.</p>
        <label className="rights-choice">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          <span>Подтверждаю, что вправе загружать фото и видео для создания работ и показа по QR-коду.
          Для чужих материалов у меня есть необходимые разрешения, в том числе законного представителя ребёнка, когда это требуется.</span>
        </label>
        {error && <p role="alert">Не удалось сохранить подтверждение. Попробуйте ещё раз.</p>}
        <button className="btn btn-primary" disabled={!checked || busy} onClick={() => void accept()}>
          {busy ? "Сохраняем…" : "Принять и продолжить"}
        </button>
      </section>
    </main>
  );
}
