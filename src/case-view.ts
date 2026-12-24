import type { ResearchArtifact, ResearchCase, ResearchClaim, ResearchPerson, ResearchRelationship, ResearchTask, SearchAttempt } from '../shared/types';

export type CasePerson = {
  person: ResearchPerson;
  /** Duplicate records merged into this person; never listed as people of their own. */
  merged: ResearchPerson[];
  artifacts: ResearchArtifact[];
  claims: ResearchClaim[];
  relations: ResearchRelationship[];
  tasks: ResearchTask[];
  searches: SearchAttempt[];
};

/** Splits the case into people shown in the tree and records that are not, each with all of their material. */
export function groupCase(researchCase: ResearchCase, treePersonIds: ReadonlySet<string>): { inTree: CasePerson[]; offTree: CasePerson[] } {
  const known = new Set(researchCase.people.map(person => person.id));
  const isMerged = (person: ResearchPerson) => Boolean(person.mergedIntoId && known.has(person.mergedIntoId));
  const entries = researchCase.people.filter(person => !isMerged(person)).map(person => {
    const merged = researchCase.people.filter(item => item.mergedIntoId === person.id);
    const ids = new Set([person.id, ...merged.map(item => item.id)]);
    const has = (list: string[]) => list.some(id => ids.has(id));
    const claims = researchCase.claims.filter(claim => has(claim.subjectPersonIds));
    const cited = new Set([person, ...merged].flatMap(item => item.sourceArtifactIds).concat(claims.flatMap(claim => claim.artifactIds)));
    return {
      person, merged, claims,
      artifacts: researchCase.artifacts.filter(artifact => cited.has(artifact.id) || has(artifact.personIds)),
      relations: researchCase.relationships.filter(item => has([item.personAId, item.personBId])),
      tasks: (researchCase.tasks ?? []).filter(task => has(task.personIds)),
      searches: researchCase.searches.filter(search => has(search.targetPersonIds)),
    };
  });
  const shown = (entry: CasePerson) => Boolean(entry.person.treePersonId && treePersonIds.has(entry.person.treePersonId));
  return { inTree: entries.filter(shown), offTree: entries.filter(entry => !shown(entry)) };
}
