import { useEffect, useId, useState } from 'react';
import {
  beginGoogleBusinessVisit, clearStatisticsContext, googleBusinessPlacement,
  readGoogleBusinessAttribution, setStatisticsChoice, statisticsChoiceKey,
  statisticsChoice, trackGoogleBusinessEvent,
} from '../../lib/googleBusinessAttribution';
import { callStatisticsRpc, recordStatisticsEvent } from '../../lib/supabaseClient';
import './StatisticsPreferences.css';

export default function StatisticsPreferences({ manageOnly = false }) {
  const [placement] = useState(() => googleBusinessPlacement(window.location.search));
  const [choice, setChoice] = useState(statisticsChoice);
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const title = useId();

  useEffect(() => {
    if (manageOnly || (!placement && !readGoogleBusinessAttribution())) return;
    let active = true;
    callStatisticsRpc('kitchen_google_business_enabled').then((result) => {
      if (!active) return;
      if (result !== true && statisticsChoice() === 'accept') clearStatisticsContext();
      setEnabled(result === true);
    }).catch(() => {});
    return () => { active = false; };
  }, [placement, manageOnly]);

  useEffect(() => {
    if (!enabled || choice !== 'accept' || manageOnly) return;
    beginGoogleBusinessVisit(placement);
    void trackGoogleBusinessEvent(recordStatisticsEvent, 'visit');
  }, [enabled, choice, placement, manageOnly]);

  useEffect(() => {
    const refresh = () => {
      const current = statisticsChoice();
      if (current === 'reject') clearStatisticsContext();
      setChoice(current);
    };
    const syncChoice = (event) => {
      if (event.key === statisticsChoiceKey || event.key === null) refresh();
    };
    window.addEventListener('storage', syncChoice);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.removeEventListener('storage', syncChoice);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);

  const saveChoice = (value) => {
    setStatisticsChoice(value);
    setChoice(statisticsChoice());
    setOpen(false);
  };

  return (
    <div className="stats-preferences">
      <button className="stats-preferences-link" type="button" onClick={() => setOpen(!open)}>
        Preferenze privacy
      </button>
      {(open || (enabled && placement && !choice)) && (
        <section className="stats-preferences-card" aria-labelledby={title}>
          <h2 id={title}>Statistiche facoltative</h2>
          <p>Se accetti, misuriamo visite, avvii checkout e ordini pagati da Google Business. Puoi ordinare anche se rifiuti.</p>
          <a href="/kitchen/privacy">Informativa privacy</a>
          <div className="stats-preferences-actions">
            <button type="button" onClick={() => saveChoice('reject')}>Rifiuta statistiche</button>
            <button type="button" onClick={() => saveChoice('accept')}>Accetta statistiche</button>
          </div>
        </section>
      )}
    </div>
  );
}
