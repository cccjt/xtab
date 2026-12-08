export type UpdateTrigger = 'automatic' | 'manual' | 'online'
export interface InstalledComponent {
  id: string
  version: string
  sha256?: string
}
export interface UpdateCandidate {
  id: string
  version: string
  descriptorUrl: string
  sha256: string
}
export interface UpdateResult {
  status: 'current' | 'available' | 'deferred' | 'offline' | 'unavailable' | 'disabled'
  nextCheckAt: number
  candidates: UpdateCandidate[]
}
export interface UpdateCheckState {
  lastAttempt: number
  lastSuccess: number
  nextCheckAt: number
  retryAfterUntil: number
  failureCount: number
}
export interface ComponentRelease extends UpdateCandidate {
  minSdk: number
  maxSdk: number
  dependencies: Record<string, string>
  rollbackFrom?: string[]
}
export interface ComponentIndex {
  schema: 1
  channel: 'stable'
  revision: number
  publishedAt: string
  components: ComponentRelease[]
}
export interface SignedIndex {
  keyId: string
  algorithm: 'ECDSA-P256-SHA256'
  payload: string
  signature: string
}
export interface TrustedKey {
  keyId: string
  jwk: JsonWebKey
}
export interface UpdateState extends UpdateCheckState {
  revision: number
  wakeScheduled?: boolean
  offlineObserved?: boolean
  lease?: { owner: string; expiresAt: number }
  index?: ComponentIndex
  envelope?: SignedIndex
  etag?: string
}
export type UpdateStatePatch = Partial<
  UpdateCheckState & Pick<UpdateState, 'index' | 'envelope' | 'etag' | 'wakeScheduled' | 'offlineObserved'>
>
