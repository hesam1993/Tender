import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { NativeSelect } from '@/components/ui/native-select';
import { requestLocationOptions, requestPlayerProfile } from '@/lib/player-profile-client';
import { messages } from '@/locales/fa-IR';
import type { PlayerProfile, SavedProfileLocation } from '@tender/contracts';

type EditorProps = {
  sessionId: string;
  profile: PlayerProfile;
  onSaved: (profile: PlayerProfile, from: number) => void;
  onProfileObserved: (profile: PlayerProfile) => void;
  onSessionChanged: () => void;
};

function SavedLocation({ location }: { location: SavedProfileLocation }) {
  return (
    <p>
      <bdi>{location.city.label}</bdi>
      {location.neighborhood ? (
        <>
          {messages.profileLocationSeparator}
          <bdi>{location.neighborhood.label}</bdi>
        </>
      ) : null}
    </p>
  );
}

export function ProfileLocationEditor({
  sessionId,
  profile,
  onSaved,
  onProfileObserved,
  onSessionChanged,
}: EditorProps) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  function closeForm() {
    restoreFocus.current = true;
    setEditing(false);
  }
  const location = profile.location;
  const repair =
    location?.status === 'city-unavailable'
      ? messages.profileLocationRepairCity
      : location?.status === 'neighborhood-required'
        ? messages.profileLocationRepairNeighborhood
        : location?.status === 'catalog-unavailable'
          ? messages.profileLocationCoverageUnknown
          : null;

  return (
    <section aria-labelledby="profile-location-title" className="flex flex-col gap-3">
      <h2 id="profile-location-title" className="text-xl font-semibold">
        {messages.profileLocationTitle}
      </h2>
      <p className="text-muted-foreground">{messages.profileLocationHelp}</p>
      {location ? <SavedLocation location={location} /> : null}
      {repair ? <p role="status">{repair}</p> : null}
      {location?.status === 'current' && !location.neighborhood ? (
        <p>{messages.profileLocationSavedCityOnly}</p>
      ) : null}
      {editing ? (
        <LocationForm
          sessionId={sessionId}
          profile={profile}
          onSessionChanged={onSessionChanged}
          onProfileObserved={onProfileObserved}
          onCancel={closeForm}
          onSaved={(next, from) => {
            onSaved(next, from);
            closeForm();
            setSaved(true);
          }}
        />
      ) : (
        <Button
          ref={editButton}
          type="button"
          variant="outline"
          onClick={() => {
            setSaved(false);
            setEditing(true);
          }}
        >
          {messages.profileLocationEdit}
        </Button>
      )}
      {saved ? <p role="status">{messages.profileLocationSaved}</p> : null}
      {editing || location ? (
        <p className="text-sm text-muted-foreground">
          <a href="https://www.openstreetmap.org/copyright" className="underline">
            {messages.profileLocationAttribution}
          </a>
        </p>
      ) : null}
    </section>
  );
}

function useOptions(sessionId: string, onSessionChanged: () => void, cityId?: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    cityId: string | undefined;
    attempt: number;
    value: Awaited<ReturnType<typeof requestLocationOptions>>;
  }>();
  const sessionChanged = useEffectEvent(onSessionChanged);

  useEffect(() => {
    if (cityId === '') return;
    const controller = new AbortController();
    void requestLocationOptions(sessionId, controller.signal, cityId).then((value) => {
      if (controller.signal.aborted) return;
      if (value.status === 'session-changed') sessionChanged();
      else setResult({ cityId, attempt, value });
    });
    return () => controller.abort();
  }, [sessionId, cityId, attempt]);

  return {
    result: result?.cityId === cityId && result?.attempt === attempt ? result?.value : undefined,
    retry: () => setAttempt((current) => current + 1),
  };
}

function LocationForm({
  sessionId,
  profile,
  onSaved,
  onProfileObserved,
  onSessionChanged,
  onCancel,
}: EditorProps & { onCancel: () => void }) {
  const [base, setBase] = useState(profile);
  const [cityId, setCityId] = useState(
    profile.location?.status === 'city-unavailable' ? '' : (profile.location?.city.id ?? ''),
  );
  const [neighborhoodId, setNeighborhoodId] = useState(
    profile.location?.status === 'current' ? (profile.location.neighborhood?.id ?? '') : '',
  );
  const [mode, setMode] = useState<
    'editing' | 'confirm' | 'saving' | 'conflict' | 'invalid' | 'failed'
  >('editing');
  const [draftAreaCleared, setDraftAreaCleared] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const cities = useOptions(sessionId, onSessionChanged);
  const city =
    cities.result?.status === 'ready' && cities.result.options.some(({ id }) => id === cityId)
      ? cityId
      : '';
  const areas = useOptions(sessionId, onSessionChanged, city);
  const options = areas.result?.status === 'ready' ? areas.result.options : null;
  const area = options?.some(({ id }) => id === neighborhoodId) ? neighborhoodId : '';
  const cityOnly = options?.length === 0;
  const valid = !!city && (cityOnly || !!area);
  const clearingSavedArea =
    !!city && !!base.location?.neighborhood && (base.location.city.id !== city || cityOnly);
  const saving = mode === 'saving';
  const confirming = mode === 'confirm';

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    form.current?.focus();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (confirming) confirmButton.current?.focus();
  }, [confirming]);

  function showConflict(current: PlayerProfile) {
    onProfileObserved(current);
    setBase(current);
    setMode('conflict');
  }

  async function save(confirmNeighborhoodRemoval: true | undefined) {
    const signal = lifetime.current?.signal;
    if (!signal || !valid || saving) return;
    setMode('saving');
    const update = {
      version: base.version,
      cityId: city,
      neighborhoodId: area || null,
      confirmNeighborhoodRemoval,
    };
    const result = await requestPlayerProfile(sessionId, signal, update);
    if (signal.aborted) return;
    if (result.status === 'current') onSaved(result.profile, base.version);
    else if (result.status === 'profile-conflict') showConflict(result.profile);
    else if (result.status === 'session-changed') onSessionChanged();
    else if (result.status === 'location-confirmation-required') setMode('confirm');
    else if (result.status === 'invalid-location') setMode('invalid');
    else if (result.status === 'unavailable') {
      const recovered = await requestPlayerProfile(sessionId, signal);
      if (signal.aborted) return;
      if (recovered.status === 'session-changed') onSessionChanged();
      else if (
        recovered.status === 'current' &&
        recovered.profile.version === base.version + 1 &&
        recovered.profile.location?.city.id === update.cityId &&
        (recovered.profile.location.neighborhood?.id ?? null) === update.neighborhoodId
      ) {
        onSaved(recovered.profile, base.version);
      } else if (recovered.status === 'current' && recovered.profile.version !== base.version) {
        showConflict(recovered.profile);
      } else setMode('failed');
    } else setMode('failed');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || saving || confirming) return;
    if (clearingSavedArea) setMode('confirm');
    else void save(undefined);
  }

  const lookupError =
    cities.result?.status === 'unavailable' || areas.result?.status === 'unavailable';
  const lookupInvalid = areas.result?.status === 'invalid-location';
  const loading = !cities.result || (!!city && !areas.result);
  const retry = () => {
    cities.retry();
    areas.retry();
    setMode('editing');
  };

  return (
    <form
      ref={form}
      tabIndex={-1}
      aria-label={messages.profileLocationEdit}
      onSubmit={submit}
      className="flex flex-col gap-4"
      aria-busy={saving || loading}
    >
      <Field>
        <FieldLabel htmlFor="profile-location-city">{messages.profileLocationCity}</FieldLabel>
        <NativeSelect
          id="profile-location-city"
          disabled={cities.result?.status !== 'ready' || saving || confirming}
          value={city}
          onChange={(event) => {
            setDraftAreaCleared(!!neighborhoodId);
            setCityId(event.target.value);
            setNeighborhoodId('');
            setMode('editing');
          }}
        >
          <option value="">{messages.profileLocationChooseCity}</option>
          {cities.result?.status === 'ready'
            ? cities.result.options.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))
            : null}
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor="profile-location-neighborhood">
          {messages.profileLocationNeighborhood}
        </FieldLabel>
        <NativeSelect
          id="profile-location-neighborhood"
          disabled={!options?.length || saving || confirming}
          value={area}
          onChange={(event) => {
            setNeighborhoodId(event.target.value);
            setDraftAreaCleared(false);
            setMode('editing');
          }}
        >
          <option value="">{messages.profileLocationChooseNeighborhood}</option>
          {options?.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {loading ? <p role="status">{messages.profileLocationLoading}</p> : null}
      {cities.result?.status === 'ready' && cities.result.options.length === 0 ? (
        <p role="status">{messages.profileLocationNoCities}</p>
      ) : null}
      {cityOnly ? <p role="status">{messages.profileLocationCityOnly}</p> : null}
      {draftAreaCleared ? <p role="status">{messages.profileLocationCityChanged}</p> : null}
      {clearingSavedArea && !confirming ? (
        <p role="status">{messages.profileLocationClearNeighborhood}</p>
      ) : null}
      {lookupError || lookupInvalid || mode === 'invalid' ? (
        <Alert role="alert">
          <AlertDescription>
            <p>
              {lookupError ? messages.profileLocationLoadFailed : messages.profileLocationRejected}
            </p>
            <Button type="button" variant="outline" onClick={retry}>
              {messages.profileLocationRetry}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {mode === 'conflict' ? (
        <Alert role="alert">
          <AlertDescription>
            <p>{messages.profileLocationConflict}</p>
          </AlertDescription>
        </Alert>
      ) : null}
      {mode === 'failed' ? <p role="alert">{messages.profileLocationSaveFailed}</p> : null}
      <Button
        ref={saveButton}
        type="submit"
        disabled={!valid || saving || confirming || mode === 'invalid'}
      >
        {saving ? messages.profileSaving : messages.profileLocationSave}
      </Button>
      {confirming ? (
        <div className="flex flex-col gap-3">
          <p role="alert">{messages.profileLocationClearNeighborhood}</p>
          <Button ref={confirmButton} type="button" onClick={() => void save(true)}>
            {messages.profileLocationConfirmation}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setMode('editing');
              requestAnimationFrame(() => saveButton.current?.focus());
            }}
          >
            {messages.profileLocationBackToEdit}
          </Button>
        </div>
      ) : null}
      <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
        {messages.profileLocationCancel}
      </Button>
    </form>
  );
}
