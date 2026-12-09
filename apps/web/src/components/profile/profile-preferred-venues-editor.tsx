import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  type PlayerProfile,
  type PreferredVenue,
  type CatalogVenueSnapshot,
} from '@tender/contracts';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { requestPlayerProfile, requestVenueOptions } from '@/lib/player-profile-client';
import { applyVenueEdits, preferredVenueSaveMatches } from '@/lib/preferred-venue-draft';
import { latestObservedProfile } from '@/lib/profile-save-recovery';
import { messages } from '@/locales/fa-IR';
import { useLocationOptions } from '@/lib/use-profile-location-options';

type Props = {
  sessionId: string;
  profile: PlayerProfile;
  readLatestProfile: () => PlayerProfile;
  onSaved: (profile: PlayerProfile, from: number) => void;
  onProfileObserved: (profile: PlayerProfile) => void;
  onSessionChanged: () => void;
  onRepairLocation: () => void;
};

function VenueLabel({ venue }: { venue: CatalogVenueSnapshot }) {
  return (
    <span>
      <bdi>{venue.label}</bdi>
      {messages.profileLocationSeparator}
      <bdi>{venue.city.label}</bdi>
      {venue.neighborhood ? (
        <>
          {messages.profileLocationSeparator}
          <bdi>{venue.neighborhood.label}</bdi>
        </>
      ) : null}
    </span>
  );
}

function SavedVenues({ venues }: { venues: readonly PreferredVenue[] }) {
  return venues.length ? (
    <ul className="flex flex-col gap-2" aria-label={messages.profileVenuesCurrent}>
      {venues.map((venue) => (
        <li key={venue.id}>
          <VenueLabel venue={venue} />
          {venue.status === 'unavailable' ? <p>{messages.profileVenuesUnavailable}</p> : null}
        </li>
      ))}
    </ul>
  ) : (
    <p>{messages.profileVenuesUnset}</p>
  );
}

export function ProfilePreferredVenuesEditor(props: Props) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);

  useEffect(() => {
    if (!editing && restore.current) {
      restore.current = false;
      edit.current?.focus();
    }
  }, [editing]);

  function close(repair = false) {
    restore.current = !repair;
    setEditing(false);
    if (repair) props.onRepairLocation();
  }

  return (
    <section aria-labelledby="preferred-venues-title" className="flex flex-col gap-3">
      <h2 id="preferred-venues-title" className="text-xl font-semibold">
        {messages.profileVenuesTitle}
      </h2>
      {editing ? (
        <VenueForm
          {...props}
          onCancel={() => close()}
          onRepairLocation={() => close(true)}
          onSaved={(profile, from) => {
            props.onSaved(profile, from);
            setSaved(true);
          }}
          onComplete={close}
        />
      ) : (
        <>
          <SavedVenues venues={props.profile.preferredVenues ?? []} />
          <Button
            ref={edit}
            type="button"
            variant="outline"
            onClick={() => {
              setSaved(false);
              setEditing(true);
            }}
          >
            {messages.profileVenuesEdit}
          </Button>
        </>
      )}
      {saved ? <p role="status">{messages.profileVenuesSaved}</p> : null}
    </section>
  );
}

type LookupResult = Awaited<ReturnType<typeof requestVenueOptions>>;

function useVenueOptions(city: string, search: string, neighborhood: string) {
  const key = JSON.stringify([city, search, neighborhood]);
  const [result, setResult] = useState<{ key: string; value: LookupResult }>();
  const [attempt, setAttempt] = useState(0);
  const pagination = useRef<AbortController | null>(null);
  const [pendingPage, setPendingPage] = useState<AbortController>();
  const visible = result?.key === key ? result.value : undefined;

  useEffect(() => {
    if (!city) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        void requestVenueOptions(city, controller.signal, {
          q: search,
          neighborhoodId: neighborhood,
        }).then((value) => {
          if (!controller.signal.aborted) setResult({ key, value });
        });
      },
      search ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
      pagination.current?.abort();
      pagination.current = null;
    };
  }, [key, city, search, neighborhood, attempt]);

  async function loadMore() {
    if (visible?.status !== 'ready' || !visible.page.nextCursor || pagination.current) return;
    const controller = new AbortController();
    pagination.current = controller;
    setPendingPage(controller);
    const value = await requestVenueOptions(city, controller.signal, {
      q: search,
      neighborhoodId: neighborhood,
      after: visible.page.nextCursor,
    });
    if (controller.signal.aborted) return;
    pagination.current = null;
    setPendingPage(undefined);
    if (value.status !== 'ready') {
      setResult({ key, value });
      return;
    }
    const ids = new Set(visible.page.options.map(({ id }) => id));
    const additions = value.page.options.filter(({ id }) => !ids.has(id));
    setResult({
      key,
      value: {
        ...value,
        page: {
          ...value.page,
          options: [...visible.page.options, ...additions],
        },
      },
    });
  }

  return {
    result: visible,
    retry: () => {
      setResult(undefined);
      setAttempt((previous) => previous + 1);
    },
    hasMore: visible?.status === 'ready' && !!visible.page.nextCursor,
    loadingMore: !!pendingPage && !pendingPage.signal.aborted,
    loadMore,
  };
}

function VenueForm({
  sessionId,
  profile,
  readLatestProfile,
  onSaved,
  onProfileObserved,
  onSessionChanged,
  onCancel,
  onRepairLocation,
  onComplete,
}: Props & { onCancel: () => void; onComplete: (repair?: boolean) => void }) {
  const [base, setBase] = useState(profile);
  const [edits, setEdits] = useState(new Map<string, PreferredVenue | null>());
  const [rejected, setRejected] = useState(new Set<string>());
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ city: '', id: '' });
  const [feedback, setFeedback] = useState<'conflict' | 'failed' | null>(null);
  const [saving, setSaving] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const selectedGroup = useRef<HTMLDivElement>(null);
  const repairGroup = useRef<HTMLDivElement>(null);
  const operation = useRef<AbortController | null>(null);
  const city = base.location?.status === 'city-unavailable' ? '' : (base.location?.city.id ?? '');
  const neighborhood = filter.city === city ? filter.id : '';
  const areas = useLocationOptions(sessionId, onSessionChanged, city);
  const lookup = useVenueOptions(city, search, neighborhood);
  const saved = base.preferredVenues ?? [];
  const selected = applyVenueEdits(saved, edits);
  const selectedIds = new Set(selected.map(({ id }) => id));
  const savedIds = new Set(saved.map(({ id }) => id));
  const additionsPaused = !city || lookup.result?.status === 'city-unavailable';
  const dirty = !preferredVenueSaveMatches(base, base.location?.city.id ?? null, [...selectedIds]);
  const invalid = new Set(
    selected
      .filter(
        (venue) =>
          !savedIds.has(venue.id) &&
          (additionsPaused || venue.city.id !== city || rejected.has(venue.id)),
      )
      .map(({ id }) => id),
  );

  useEffect(() => {
    form.current?.focus();
    return () => operation.current?.abort();
  }, []);

  useEffect(() => {
    if (repairing) repairGroup.current?.focus();
  }, [repairing]);

  function toggle(venue: PreferredVenue, checked: boolean) {
    setEdits((previous) => {
      const next = new Map(previous);
      if (checked === savedIds.has(venue.id)) next.delete(venue.id);
      else next.set(venue.id, checked ? venue : null);
      return next;
    });
  }

  function showConflict(current: PlayerProfile, invalidIds?: string[]) {
    const latest = latestObservedProfile(current, readLatestProfile());
    onProfileObserved(latest);
    setBase(latest);
    if (latest.version === current.version && invalidIds) setRejected(new Set(invalidIds));
    setFeedback('conflict');
    setRepairing(false);
  }

  async function save(repair = false) {
    if (operation.current || invalid.size) return;
    const controller = new AbortController();
    operation.current = controller;
    setSaving(true);
    setFeedback(null);
    const signal = controller.signal;
    const venueIds = [...selectedIds];
    const expectedCity = base.location?.city.id ?? null;
    const complete = (current: PlayerProfile) => {
      onSaved(current, base.version);
      onComplete(repair);
    };

    try {
      const response = await requestPlayerProfile(sessionId, signal, {
        version: base.version,
        venueIds,
      });
      if (signal.aborted) return;
      if (response.status === 'session-changed') onSessionChanged();
      else if (response.status === 'current') complete(response.profile);
      else if (response.status === 'profile-conflict')
        showConflict(response.profile, response.invalidPreferredVenueIds);
      else if (response.status === 'invalid-preferred-venues') {
        setRejected(new Set(response.venueIds));
        setRepairing(false);
      } else if (response.status === 'unavailable') {
        const recovered = await requestPlayerProfile(sessionId, signal);
        if (signal.aborted) return;
        if (recovered.status === 'session-changed') {
          onSessionChanged();
          return;
        }
        const latest = latestObservedProfile(
          recovered.status === 'current' ? recovered.profile : undefined,
          readLatestProfile(),
        );
        if (
          (recovered.status === 'current' || latest.version > base.version) &&
          preferredVenueSaveMatches(latest, expectedCity, venueIds)
        )
          complete(latest);
        else if (latest.version !== base.version) showConflict(latest);
        else setFeedback('failed');
      } else setFeedback('failed');
    } finally {
      operation.current = null;
      if (!signal.aborted) setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save();
  }

  const availability = lookup.result;
  return (
    <form
      ref={form}
      tabIndex={-1}
      aria-label={messages.profileVenuesEdit}
      className="flex flex-col gap-4"
      onSubmit={submit}
      aria-busy={saving}
    >
      {feedback === 'conflict' ? (
        <div role="alert">
          <p>{messages.profileVenuesConflict}</p>
          <SavedVenues venues={saved} />
        </div>
      ) : null}
      <FieldSet disabled={saving} className="gap-3">
        <FieldLegend className="sr-only">{messages.profileVenuesTitle}</FieldLegend>
        <div
          ref={selectedGroup}
          role="group"
          tabIndex={-1}
          aria-label={messages.profileVenuesSelected}
        >
          {selected.length ? (
            <ul aria-label={messages.profileVenuesSelected} className="flex flex-col gap-3">
              {selected.map((venue) => (
                <li key={venue.id} className="flex flex-wrap items-center justify-between gap-2">
                  <VenueLabel venue={venue} />
                  {venue.status === 'unavailable' || invalid.has(venue.id) ? (
                    <span>{messages.profileVenuesUnavailable}</span>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      selectedGroup.current?.focus();
                      toggle(venue, false);
                    }}
                  >
                    {messages.profileVenuesRemove(venue.label)}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p>{messages.profileVenuesUnset}</p>
          )}
        </div>
        {invalid.size ? <p role="alert">{messages.profileVenuesInvalid}</p> : null}
        {additionsPaused ? (
          <>
            <p role="status">{messages.profileVenuesRepair}</p>
            {repairing ? (
              <div
                ref={repairGroup}
                role="group"
                tabIndex={-1}
                aria-label={messages.profileVenuesRepairDirty}
                className="flex flex-col gap-3"
              >
                <p role="status">{messages.profileVenuesRepairDirty}</p>
                <Button type="button" disabled={!!invalid.size} onClick={() => void save(true)}>
                  {messages.profileVenuesSaveAndRepair}
                </Button>
                <Button type="button" variant="outline" onClick={onRepairLocation}>
                  {messages.profileVenuesDiscardAndRepair}
                </Button>
                <Button type="button" variant="outline" onClick={() => setRepairing(false)}>
                  {messages.profileVenuesKeepEditing}
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (dirty) setRepairing(true);
                  else onRepairLocation();
                }}
              >
                {messages.profileVenuesRepairAction}
              </Button>
            )}
          </>
        ) : (
          <>
            <Field>
              <FieldLabel htmlFor="preferred-venues-search">
                {messages.profileVenuesSearch}
              </FieldLabel>
              <Input
                id="preferred-venues-search"
                value={search}
                maxLength={120}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.preventDefault();
                }}
                onChange={(event) => {
                  setSearch(event.target.value);
                }}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="preferred-venues-filter">
                {messages.profileLocationNeighborhood}
              </FieldLabel>
              <NativeSelect
                id="preferred-venues-filter"
                value={neighborhood}
                onChange={(event) => {
                  setFilter({ city, id: event.target.value });
                }}
              >
                <option value="">{messages.profileVenuesAllAreas}</option>
                {areas.result?.status === 'ready'
                  ? areas.result.options.map(({ id, label }) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))
                  : null}
              </NativeSelect>
            </Field>
            {areas.result?.status === 'unavailable' ? (
              <div role="alert">
                <p>{messages.profileLocationLoadFailed}</p>
                <Button type="button" variant="outline" onClick={areas.retry}>
                  {messages.profileLocationRetry}
                </Button>
              </div>
            ) : null}
            {!availability ? <p role="status">{messages.profileVenuesLoading}</p> : null}
            {availability?.status === 'unavailable' ? (
              <div role="alert">
                <p>{messages.profileVenuesLookupFailed}</p>
                <Button type="button" variant="outline" onClick={lookup.retry}>
                  {messages.profileLocationRetry}
                </Button>
              </div>
            ) : null}
            {availability?.status === 'invalid-filter' ? (
              <div role="alert">
                <p>{messages.profileVenuesInvalidFilter}</p>
                <Button type="button" variant="outline" onClick={() => setFilter({ city, id: '' })}>
                  {messages.profileVenuesResetFilter}
                </Button>
              </div>
            ) : null}
            {availability?.status === 'ready' && !availability.page.options.length ? (
              <p role="status">
                {availability.page.hasActiveVenues
                  ? messages.profileVenuesNoMatches
                  : messages.profileVenuesEmpty}
              </p>
            ) : null}
            <FieldGroup className="gap-1" data-slot="checkbox-group">
              {availability?.status === 'ready'
                ? availability.page.options.map((venue) => (
                    <Field key={venue.id} orientation="horizontal">
                      <FieldLabel className="min-h-11 cursor-pointer px-2">
                        <input
                          type="checkbox"
                          disabled={rejected.has(venue.id)}
                          className="size-5 shrink-0 accent-selection focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          checked={selectedIds.has(venue.id)}
                          onChange={(event) =>
                            toggle({ ...venue, status: 'active' }, event.target.checked)
                          }
                        />
                        <VenueLabel venue={venue} />
                      </FieldLabel>
                    </Field>
                  ))
                : null}
            </FieldGroup>
            {lookup.hasMore ? (
              <Button
                type="button"
                variant="outline"
                disabled={lookup.loadingMore}
                onClick={() => void lookup.loadMore()}
              >
                {lookup.loadingMore
                  ? messages.profileVenuesLoading
                  : messages.profileVenuesLoadMore}
              </Button>
            ) : null}
          </>
        )}
        {feedback === 'failed' ? <p role="alert">{messages.profileVenuesSaveFailed}</p> : null}
        <Button type="submit" disabled={!!invalid.size}>
          {saving ? messages.profileVenuesSaving : messages.profileVenuesSave}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {messages.profileVenuesCancel}
        </Button>
      </FieldSet>
    </form>
  );
}
