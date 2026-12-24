import type { Dossier, Person, ResearchCase, ResearchPerson, Tree } from '../shared/types.js';

export type DossierOptions = {
  /** Hide people who may be alive: used by share links unless the owner allows it. */
  redactLiving?: boolean;
  /** URL for a stored scan, or null when media must not be shown. */
  mediaUrl?: (artifactId: string) => string | null;
  now?: Date;
};

const DEATH_WORDS = /(?<!не )(умер|умерла|погиб|убит|пропал|пропала)|†/i;
/** A death estimate that opens with a date; "не сообщены" or "жив в 2007" do not count. */
const DEATH_DATE = /^\s*(\[≠\]\s*)?(около\s+|ок\.\s*)?(\d{1,2}\.\d{1,2}\.)?(1[5-9]|20)\d\d/;
const RELATION_LABEL: Record<string, [string, string]> = {
  parent: ['родитель', 'ребёнок'],
  spouse: ['супруг(а)', 'супруг(а)'],
  sibling: ['брат или сестра', 'брат или сестра'],
  other: ['связь', 'связь'],
};

function years(value: string | undefined): number[] {
  return [...(value ?? '').matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)].map(match => Number(match[1]));
}

function split(value: string | undefined): string[] {
  return (value ?? '').split(/;\s*/).map(item => item.trim()).filter(Boolean);
}

export function researchPersonFor(researchCase: ResearchCase, treePersonId: string): ResearchPerson | undefined {
  return researchCase.people.find(person => person.treePersonId === treePersonId);
}

/**
 * A person counts as possibly living unless something says otherwise:
 * a death record, a birth more than 100 years ago, or a child born more than 90 years ago.
 */
export function mayBeLiving(person: Person, researchCase: ResearchCase, tree: Tree, now = new Date()): boolean {
  const research = researchPersonFor(researchCase, person.id);
  if (research?.livingStatus === 'living') return true;
  if (research?.livingStatus === 'deceased') return false;
  if (person.death) return false;
  const estimate = research?.deathEstimate ?? '';
  if (DEATH_DATE.test(estimate) || DEATH_WORDS.test(estimate)) return false;
  const year = now.getUTCFullYear();
  const born = person.birth?.year ?? years(research?.birthEstimate)[0];
  if (born) return born > year - 100;
  const childYears = tree.relations
    .filter(relation => relation.type === 'parent' && relation.fromId === person.id)
    .map(relation => tree.people.find(item => item.id === relation.toId)?.birth?.year)
    .filter((value): value is number => typeof value === 'number');
  return !childYears.some(child => child <= year - 90);
}

export const HIDDEN_NAME = 'Живой родственник';

/**
 * The tree as a share link shows it while living people are hidden: possibly living people keep only their place,
 * others keep name and years. Free text may name a living relative in any form, so none of it is sent.
 */
export function redactTree(tree: Tree, researchCase: ResearchCase, now = new Date()): Tree {
  return {
    people: tree.people.map(person => mayBeLiving(person, researchCase, tree, now)
      ? { id: person.id, name: HIDDEN_NAME, provenance: person.provenance, createdAt: person.createdAt, ...(person.sex ? { sex: person.sex } : {}) }
      : { id: person.id, name: person.name, sex: person.sex, birth: yearsOnly(person.birth), death: yearsOnly(person.death), provenance: person.provenance, createdAt: person.createdAt }),
    relations: tree.relations.map(relation => ({ id: relation.id, type: relation.type, fromId: relation.fromId, toId: relation.toId, provenance: relation.provenance })),
  };
}

function yearsOnly(event: Person['birth']): Person['birth'] {
  return event?.year ? { year: event.year, ...(event.approximate ? { approximate: true } : {}) } : undefined;
}

const lifeYear = (event: Person['birth']) => event?.year ? (event.approximate ? 'около ' : '') + event.year : '';

/** The card while living people are hidden: structured tree facts only, no research text or documents. */
function restrictedDossier(researchCase: ResearchCase, tree: Tree, person: Person, now: Date): Dossier {
  const base: Dossier = {
    treePersonId: person.id, redacted: false, restricted: true, name: person.name, livingStatus: 'deceased',
    names: [person.name], birth: [lifeYear(person.birth)].filter(Boolean), death: [lifeYear(person.death)].filter(Boolean), places: [],
    claims: [], artifacts: [], relations: [], tasks: [], openQuestions: [], searches: { total: 0, recent: [] },
  };
  base.relations = tree.relations.filter(item => item.fromId === person.id || item.toId === person.id).flatMap(item => {
    const outgoing = item.fromId === person.id;
    const other = tree.people.find(entry => entry.id === (outgoing ? item.toId : item.fromId));
    if (!other) return [];
    const [fromLabel, toLabel] = RELATION_LABEL[item.type] ?? RELATION_LABEL.other;
    const research = researchCase.relationships.find(entry => entry.treeRelationId === item.id);
    return [{
      id: item.id, kind: item.type, label: outgoing ? toLabel : fromLabel,
      otherName: mayBeLiving(other, researchCase, tree, now) ? HIDDEN_NAME : other.name, otherTreePersonId: other.id,
      status: research?.status ?? 'unresolved', confidence: research?.confidence ?? 'low', rationale: '',
    }];
  });
  return base;
}

export function buildDossier(researchCase: ResearchCase, tree: Tree, treePersonId: string, options: DossierOptions = {}): Dossier | null {
  const person = tree.people.find(item => item.id === treePersonId);
  if (!person) return null;
  const now = options.now ?? new Date();
  const research = researchPersonFor(researchCase, treePersonId);
  const living = mayBeLiving(person, researchCase, tree, now);
  const empty: Dossier = {
    treePersonId, redacted: true, name: HIDDEN_NAME, livingStatus: 'living', names: [], birth: [], death: [], places: [],
    claims: [], artifacts: [], relations: [], tasks: [], openQuestions: [], searches: { total: 0, recent: [] },
  };
  if (options.redactLiving) return living ? empty : restrictedDossier(researchCase, tree, person, now);

  const researchById = new Map(researchCase.people.map(item => [item.id, item]));
  const labelOf = (id: string) => {
    const other = researchById.get(id);
    return other ? { name: other.preferredLabel, treePersonId: other.treePersonId } : { name: id };
  };

  const pid = research?.id;
  const claims = pid ? researchCase.claims.filter(claim => claim.subjectPersonIds.includes(pid)) : [];
  const artifactIds = new Set<string>([
    ...(research?.sourceArtifactIds ?? []),
    ...(pid ? researchCase.artifacts.filter(artifact => artifact.personIds.includes(pid)).map(artifact => artifact.id) : []),
    ...claims.flatMap(claim => claim.artifactIds),
  ]);
  const artifacts = researchCase.artifacts.filter(artifact => artifactIds.has(artifact.id)).map(artifact => {
    const url = (artifact.sourceUrlOrPath ?? '').split(/;\s*/).find(item => /^https?:\/\//.test(item));
    const mediaUrl = artifact.media ? options.mediaUrl?.(artifact.id) ?? undefined : undefined;
    return {
      id: artifact.id, sourceTitle: artifact.sourceTitle, sourceType: artifact.sourceType, sourceUrlOrPath: url ? undefined : artifact.sourceUrlOrPath,
      repositoryOrArchive: artifact.repositoryOrArchive, archivalReference: artifact.archivalReference, recordDateAsWritten: artifact.recordDateAsWritten,
      placeAsWritten: artifact.placeAsWritten, capturedAt: artifact.capturedAt, summary: artifact.summary ?? '', originality: artifact.originality,
      legibility: artifact.legibility, independenceGroup: artifact.independenceGroup, ...(url ? { url } : {}), ...(mediaUrl ? { mediaUrl } : {}),
    };
  }).sort((a, b) => Number(Boolean(b.mediaUrl)) - Number(Boolean(a.mediaUrl)) || a.id.localeCompare(b.id));

  const relations = pid ? researchCase.relationships.filter(item => item.personAId === pid || item.personBId === pid).map(item => {
    const outgoing = item.personAId === pid;
    const other = labelOf(outgoing ? item.personBId : item.personAId);
    const [fromLabel, toLabel] = RELATION_LABEL[item.relationshipType] ?? RELATION_LABEL.other;
    return {
      id: item.id, kind: item.relationshipType, label: item.label ?? (outgoing ? toLabel : fromLabel), otherName: other.name,
      ...(other.treePersonId ? { otherTreePersonId: other.treePersonId } : {}), status: item.status, confidence: item.confidence, rationale: item.rationale ?? '',
    };
  }) : [];

  const tasks = pid ? (researchCase.tasks ?? []).filter(task => task.status === 'open' && task.personIds.includes(pid)) : [];
  const openQuestions = claims.filter(claim => ['unresolved', 'hypothesis', 'contradicted'].includes(claim.status)).map(claim => ({ claimId: claim.id, text: claim.claimText, nextAction: claim.nextAction || undefined, status: claim.status }));
  const searches = pid ? researchCase.searches.filter(search => search.targetPersonIds.includes(pid)) : [];

  const names = [person.name, ...(research?.names ?? []).map(name => name.asWritten)].filter((value, index, all) => value && all.indexOf(value) === index);
  const lifeEvent = (event: Person['birth']) => [lifeYear(event), event?.year ? event.place : ''].filter(Boolean).join(', ');
  return {
    treePersonId, redacted: false, name: person.name, researchPersonId: pid, livingStatus: research?.livingStatus ?? (living ? 'unknown' : 'deceased'),
    candidateStatus: research?.candidateStatus, names,
    birth: research?.birthEstimate ? split(research.birthEstimate) : [lifeEvent(person.birth)].filter(Boolean),
    death: research?.deathEstimate ? split(research.deathEstimate) : [lifeEvent(person.death)].filter(Boolean),
    places: research?.placesAsWritten ?? [],
    notes: [person.note, research?.notes].filter(Boolean).join('\n') || undefined,
    claims: claims.map(claim => ({ id: claim.id, claimText: claim.claimText, claimType: claim.claimType, status: claim.status, confidence: claim.confidence, rationale: claim.rationale ?? '', nextAction: claim.nextAction, artifactIds: claim.artifactIds })),
    artifacts, relations, tasks, openQuestions,
    searches: { total: searches.length, recent: searches.slice(-12).reverse().map(search => ({ id: search.id, timestamp: search.timestamp, sourceOrDomain: search.sourceOrDomain, query: search.query, resultStatus: search.resultStatus })) },
  };
}

/** Whether a share link may serve this artifact's stored file. A scan cannot be checked for living people's data. */
export function artifactShareable(researchCase: ResearchCase, artifactId: string, redactLiving: boolean): boolean {
  return !redactLiving && Boolean(researchCase.artifacts.find(item => item.id === artifactId)?.media);
}
