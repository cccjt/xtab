export interface AggregateSearchEngine {
  key: string
  title: string
  url: string
}
export interface AggregateSearchPayload {
  query: string
  engines: AggregateSearchEngine[]
}
export declare const AGGREGATE_SEARCH_PAGE: string
export declare const AGGREGATE_FRAME_NAME: string
export declare const AGGREGATE_MAX_ENGINES: number
export declare const AGGREGATE_MAX_QUERY: number
export declare function normalizeAggregateEngines(list: unknown): AggregateSearchEngine[]
export declare function aggregateSearchUrl(query: unknown, engines: unknown, base?: string): string
export declare function parseAggregateSearchParams(search: string): AggregateSearchPayload
