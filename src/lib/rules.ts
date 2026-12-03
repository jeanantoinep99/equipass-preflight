import rulesJson from '../generated/rules.json';
import type { DateFormat } from './cleaning';

export type Severity = 'blocking' | 'important' | 'info';

export interface IssueType {
  severity: Severity;
  title: string;
  field_name: string;
  expected: string;
  how_to_fix: string;
  /** 'dbt' = from dbt/seeds/quality_issue_catalogue.csv; 'proposed' = validator-only for now */
  origin: 'dbt' | 'proposed';
}

export interface ContractField {
  key: string;
  label: string;
  synonyms: string[];
  required: boolean;
  personal: boolean;
  checks: string[];
  date_formats: DateFormat[];
}

export interface Contract {
  contract: string;
  display_name: string;
  version: string;
  fields: ContractField[];
  duplicates: { fields: string[]; issue_code: string }[];
  readiness: {
    row_weight: Record<Severity, number>;
    dataset_blocking_cap: number;
    ready_threshold: number;
  };
  sex_overrides: Record<string, string>;
}

export interface Rules {
  issues: Record<string, IssueType>;
  sex_mapping: Record<string, string>;
  contracts: Contract[];
}

export const rules = rulesJson as unknown as Rules;
export const SEVERITY_ORDER: Severity[] = ['blocking', 'important', 'info'];
