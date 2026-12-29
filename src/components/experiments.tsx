import { createContext, useContext } from 'react';
import { NO_EXPERIMENTS, type Experiments } from '../project/experimental';

export type ExperimentState = {
  flags: Experiments;
  /** Links touching each node. */
  links: ReadonlyMap<string, number>;
  groups: ReadonlyMap<string, string>;
};

const ExperimentContext = createContext<ExperimentState>({ flags: NO_EXPERIMENTS, links: new Map(), groups: new Map() });

export const ExperimentProvider = ExperimentContext.Provider;

export function useExperiments(): ExperimentState {
  return useContext(ExperimentContext);
}
