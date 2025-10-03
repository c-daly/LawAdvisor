import { setTimeout as delay } from 'node:timers/promises';

export interface BillQueryParams {
  jurisdiction?: string;
  classification?: string[];
  updatedSince?: string;
  session?: string;
  search?: string;
  page?: number;
  perPage?: number;
}

export interface PaginationInfo {
  page: number;
  perPage: number;
  maxPage?: number;
  totalItems?: number;
}

export interface PaginatedResults<T> {
  results: T[];
  pagination?: PaginationInfo;
}

export interface BillAction {
  id: string;
  description: string;
  date?: string;
  organization?: string;
  classification: string[];
}

export interface BillSponsorship {
  id: string;
  name: string;
  classification?: string;
  party?: string;
  role?: string;
  primary: boolean;
}

export interface OpenStatesBillResult {
  id: string;
  title: string;
  identifier: string;
  classification?: string[];
  subject?: string[];
  session?: string;
  jurisdiction?: {
    name?: string;
    classification?: string;
  };
  fromOrganization?: {
    name: string;
    classification?: string;
    jurisdiction?: string;
  };
  firstActionDate?: string;
  latestActionDate?: string;
  latestActionDescription?: string;
  latestAction?: {
    description: string;
    date: string;
  };
  openstatesUrl?: string;
}

export interface OpenStatesBillDetail extends OpenStatesBillResult {
  actions: BillAction[];
  sponsorships: BillSponsorship[];
}

export interface PeopleQueryParams {
  name?: string;
  jurisdiction?: string;
  chamber?: 'upper' | 'lower';
  party?: string;
  district?: string;
  page?: number;
  perPage?: number;
}

export interface OpenStatesPerson {
  id: string;
  name: string;
  party?: string;
  email?: string;
  image?: string;
  currentRole?: {
    title?: string;
    orgClassification?: string;
    district?: string;
    divisionId?: string;
  };
  jurisdiction?: string;
  openstatesUrl?: string;
}

export class OpenStatesError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = 'OpenStatesError';
  }
}

export const BILL_INCLUDE_OPTIONS = [
  'actions',
  'sponsorships',
  'documents',
  'versions',
  'votes',
  'related_bills',
  'sources',
  'abstracts',
  'other_identifiers',
  'other_titles',
] as const;

export type BillInclude = (typeof BILL_INCLUDE_OPTIONS)[number];

const BILL_INCLUDE_SET = new Set<BillInclude>(BILL_INCLUDE_OPTIONS);

const isBillInclude = (value: unknown): value is BillInclude =>
  typeof value === 'string' && BILL_INCLUDE_SET.has(value as BillInclude);

export class OpenStatesClient {
  private readonly baseUrl = 'https://v3.openstates.org';

  constructor(private readonly apiKey = process.env.OPENSTATES_API_KEY ?? '') {
    if (!this.apiKey) {
      throw new Error('OPENSTATES_API_KEY is required to initialize OpenStatesClient.');
    }
  }

  async getBills(params: BillQueryParams = {}): Promise<PaginatedResults<OpenStatesBillResult>> {
    const url = new URL(`${this.baseUrl}/bills`);

    if (params.jurisdiction) url.searchParams.append('jurisdiction', params.jurisdiction);
    if (params.updatedSince) url.searchParams.append('updated_since', params.updatedSince);
    if (params.session) url.searchParams.append('session', params.session);
    if (params.search) url.searchParams.append('q', params.search);
    if (params.page) url.searchParams.append('page', String(params.page));
    if (params.perPage) url.searchParams.append('per_page', String(this.clampPerPage(params.perPage)));
    if (params.classification) {
      params.classification.forEach((value) => url.searchParams.append('classification', value));
    }

    const { payload, status } = await this.request(url);
    return this.parseBillList(payload, status);
  }

  async getBillDetails(
    billId: string,
    include: BillInclude[] = ['actions', 'sponsorships']
  ): Promise<OpenStatesBillDetail> {
    if (!billId) {
      throw new Error('billId is required to fetch bill details.');
    }

    const url = new URL(`${this.baseUrl}/bills/${encodeURIComponent(billId)}`);
    const safeIncludes = include.filter((item): item is BillInclude => isBillInclude(item));
    safeIncludes.forEach((item) => url.searchParams.append('include', item));

    const { payload, status } = await this.request(url);
    if (!payload || typeof payload !== 'object') {
      throw new OpenStatesError('Malformed OpenStates API response', status);
    }
    if ('detail' in payload) {
      throw new OpenStatesError(String((payload as { detail: unknown }).detail), status);
    }

    return this.normalizeBillDetail(payload as Record<string, unknown>);
  }

  async searchPeople(params: PeopleQueryParams = {}): Promise<PaginatedResults<OpenStatesPerson>> {
    const url = new URL(`${this.baseUrl}/people`);

    if (params.name) url.searchParams.append('name', params.name);
    if (params.jurisdiction) url.searchParams.append('jurisdiction', params.jurisdiction);
    if (params.chamber) url.searchParams.append('org_classification', params.chamber);
    if (params.party) url.searchParams.append('party', params.party);
    if (params.district) url.searchParams.append('district', params.district);
    if (params.page) url.searchParams.append('page', String(params.page));
    if (params.perPage) url.searchParams.append('per_page', String(this.clampPerPage(params.perPage)));

    const { payload, status } = await this.request(url);
    return this.parsePeopleList(payload, status);
  }

  private async request(url: URL, retry = 0): Promise<{ payload: unknown; status: number }> {
    const response = await fetch(url, {
      headers: {
        'X-API-KEY': this.apiKey,
        Accept: 'application/json',
      },
    });

    if (response.status === 429) {
      const retryAfter = this.getRetryAfterMs(response.headers.get('retry-after')) ?? 1000;
      if (retry < 3) {
        await delay(retryAfter);
        return this.request(url, retry + 1);
      }
      throw new OpenStatesError('Rate limited by OpenStates API', response.status, retryAfter);
    }

    if (response.status === 401) {
      throw new OpenStatesError('Unauthorized request to OpenStates API', response.status);
    }

    if (response.status === 404) {
      throw new OpenStatesError('Requested OpenStates resource was not found', response.status);
    }

    const status = response.status;

    if (!response.ok) {
      const body = await response.text();
      throw new OpenStatesError(`Unexpected response from OpenStates API: ${body}`, status);
    }

    const payload = await response.json();
    return { payload, status };
  }

  private getRetryAfterMs(headerValue: string | null): number | undefined {
    if (!headerValue) return undefined;
    const seconds = Number(headerValue);
    if (!Number.isNaN(seconds)) {
      return seconds * 1000;
    }

    const date = Date.parse(headerValue);
    if (!Number.isNaN(date)) {
      return date - Date.now();
    }

    return undefined;
  }

  private parseBillList(
    payload: unknown,
    status: number | undefined
  ): PaginatedResults<OpenStatesBillResult> {
    if (payload && typeof payload === 'object') {
      if ('detail' in payload) {
        throw new OpenStatesError(String((payload as { detail: unknown }).detail), status);
      }

      if ('data' in payload && Array.isArray((payload as { data: unknown }).data)) {
        const data = (payload as { data: Array<{ id: string; attributes: Record<string, unknown> }> }).data;
        return {
          results: data.map((item) => this.normalizeFromAttributes(item)),
          pagination: this.normalizePaginationFromMeta((payload as { meta?: unknown }).meta),
        };
      }

      if ('results' in payload && Array.isArray((payload as { results: unknown }).results)) {
        const results = (payload as { results: Array<Record<string, unknown>> }).results;
        return {
          results: results.map((item) => this.normalizeFromFlat(item)),
          pagination: this.normalizePagination((payload as { pagination?: unknown }).pagination),
        };
      }
    }

    throw new OpenStatesError('Malformed OpenStates API response', status);
  }

  private parsePeopleList(
    payload: unknown,
    status: number | undefined
  ): PaginatedResults<OpenStatesPerson> {
    if (payload && typeof payload === 'object') {
      if ('detail' in payload) {
        throw new OpenStatesError(String((payload as { detail: unknown }).detail), status);
      }

      if ('results' in payload && Array.isArray((payload as { results: unknown }).results)) {
        const results = (payload as { results: Array<Record<string, unknown>> }).results;
        return {
          results: results.map((item) => this.normalizePerson(item)),
          pagination: this.normalizePagination((payload as { pagination?: unknown }).pagination),
        };
      }
    }

    throw new OpenStatesError('Malformed OpenStates API response', status);
  }

  private normalizeFromAttributes(item: { id: string; attributes: Record<string, unknown> }): OpenStatesBillResult {
    const attrs = item.attributes;
    return {
      id: item.id,
      identifier: String(attrs.identifier ?? ''),
      title: String(attrs.title ?? ''),
      classification: Array.isArray(attrs.classification)
        ? (attrs.classification as string[])
        : undefined,
      subject: Array.isArray(attrs.subject) ? (attrs.subject as string[]) : undefined,
      session: attrs.session ? String(attrs.session) : undefined,
      jurisdiction:
        typeof attrs.jurisdiction === 'object' && attrs.jurisdiction
          ? {
              name: String((attrs.jurisdiction as Record<string, unknown>).name ?? ''),
              classification: (attrs.jurisdiction as Record<string, unknown>).classification
                ? String((attrs.jurisdiction as Record<string, unknown>).classification)
                : undefined,
            }
          : undefined,
      fromOrganization:
        typeof attrs.from_organization === 'object' && attrs.from_organization
          ? {
              name: String((attrs.from_organization as Record<string, unknown>).name ?? ''),
              classification: (attrs.from_organization as Record<string, unknown>).classification
                ? String((attrs.from_organization as Record<string, unknown>).classification)
                : undefined,
              jurisdiction: (attrs.from_organization as Record<string, unknown>).jurisdiction
                ? String((attrs.from_organization as Record<string, unknown>).jurisdiction)
                : undefined,
            }
          : undefined,
      latestAction:
        typeof attrs.latest_action === 'object' && attrs.latest_action
          ? {
              description: String((attrs.latest_action as Record<string, unknown>).description ?? ''),
              date: String((attrs.latest_action as Record<string, unknown>).date ?? ''),
            }
          : undefined,
      firstActionDate: attrs.first_action_date ? String(attrs.first_action_date) : undefined,
      latestActionDate: attrs.latest_action_date ? String(attrs.latest_action_date) : undefined,
      latestActionDescription: attrs.latest_action_description
        ? String(attrs.latest_action_description)
        : undefined,
      openstatesUrl: attrs.openstates_url ? String(attrs.openstates_url) : undefined,
    } satisfies OpenStatesBillResult;
  }

  private normalizeFromFlat(item: Record<string, unknown>): OpenStatesBillResult {
    return {
      id: String(item.id ?? item.identifier ?? ''),
      identifier: String(item.identifier ?? ''),
      title: String(item.title ?? ''),
      classification: Array.isArray(item.classification)
        ? (item.classification as string[])
        : undefined,
      subject: Array.isArray(item.subject) ? (item.subject as string[]) : undefined,
      session: item.session ? String(item.session) : undefined,
      jurisdiction:
        typeof item.jurisdiction === 'object' && item.jurisdiction
          ? {
              name: String((item.jurisdiction as Record<string, unknown>).name ?? ''),
              classification: (item.jurisdiction as Record<string, unknown>).classification
                ? String((item.jurisdiction as Record<string, unknown>).classification)
                : undefined,
            }
          : undefined,
      fromOrganization:
        typeof item.from_organization === 'object' && item.from_organization
          ? {
              name: String((item.from_organization as Record<string, unknown>).name ?? ''),
              classification: (item.from_organization as Record<string, unknown>).classification
                ? String((item.from_organization as Record<string, unknown>).classification)
                : undefined,
              jurisdiction: (item.from_organization as Record<string, unknown>).jurisdiction
                ? String((item.from_organization as Record<string, unknown>).jurisdiction)
                : undefined,
            }
          : undefined,
      latestAction:
        typeof item.latest_action === 'object' && item.latest_action
          ? {
              description: String((item.latest_action as Record<string, unknown>).description ?? ''),
              date: String((item.latest_action as Record<string, unknown>).date ?? ''),
            }
          : undefined,
      firstActionDate: item.first_action_date ? String(item.first_action_date) : undefined,
      latestActionDate: item.latest_action_date ? String(item.latest_action_date) : undefined,
      latestActionDescription: item.latest_action_description
        ? String(item.latest_action_description)
        : undefined,
      openstatesUrl: item.openstates_url ? String(item.openstates_url) : undefined,
    } satisfies OpenStatesBillResult;
  }

  private normalizeBillDetail(payload: Record<string, unknown>): OpenStatesBillDetail {
    const base = this.normalizeFromFlat(payload);

    const actions = Array.isArray(payload.actions)
      ? (payload.actions as Array<Record<string, unknown>>).map((action, index) => ({
          id: String(action.id ?? `${base.id}-action-${index}`),
          description: String(action.description ?? ''),
          date: action.date ? String(action.date) : undefined,
          organization:
            typeof action.organization === 'object' && action.organization
              ? String((action.organization as Record<string, unknown>).name ?? '')
              : undefined,
          classification: Array.isArray(action.classification)
            ? (action.classification as string[])
            : [],
        }))
      : [];

    const sponsorships = Array.isArray(payload.sponsorships)
      ? (payload.sponsorships as Array<Record<string, unknown>>).map((sponsorship, index) => {
          const person = sponsorship.person as Record<string, unknown> | undefined;
          return {
            id: String(sponsorship.id ?? `${base.id}-sponsor-${index}`),
            name: String(sponsorship.name ?? person?.name ?? ''),
            classification: sponsorship.classification
              ? String(sponsorship.classification)
              : undefined,
            party: typeof person?.party === 'string' ? person.party : undefined,
            role:
              typeof person?.current_role === 'object' && person?.current_role
                ? String((person.current_role as Record<string, unknown>).title ?? '')
                : undefined,
            primary: Boolean(sponsorship.primary),
          } satisfies BillSponsorship;
        })
      : [];

    return {
      ...base,
      actions: actions.sort((a, b) => {
        if (!a.date || !b.date) return 0;
        return b.date.localeCompare(a.date);
      }),
      sponsorships,
    } satisfies OpenStatesBillDetail;
  }

  private normalizePerson(item: Record<string, unknown>): OpenStatesPerson {
    const currentRole =
      typeof item.current_role === 'object' && item.current_role
        ? {
            title: (item.current_role as Record<string, unknown>).title
              ? String((item.current_role as Record<string, unknown>).title)
              : undefined,
            orgClassification: (item.current_role as Record<string, unknown>).org_classification
              ? String((item.current_role as Record<string, unknown>).org_classification)
              : undefined,
            district: (item.current_role as Record<string, unknown>).district
              ? String((item.current_role as Record<string, unknown>).district)
              : undefined,
            divisionId: (item.current_role as Record<string, unknown>).division_id
              ? String((item.current_role as Record<string, unknown>).division_id)
              : undefined,
          }
        : undefined;

    return {
      id: String(item.id ?? ''),
      name: String(item.name ?? ''),
      party: item.party ? String(item.party) : undefined,
      email: item.email ? String(item.email) : undefined,
      image: item.image ? String(item.image) : undefined,
      currentRole,
      jurisdiction:
        typeof item.jurisdiction === 'object' && item.jurisdiction
          ? String((item.jurisdiction as Record<string, unknown>).name ?? '')
          : undefined,
      openstatesUrl: item.openstates_url ? String(item.openstates_url) : undefined,
    } satisfies OpenStatesPerson;
  }

  private normalizePagination(raw: unknown): PaginationInfo | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const pagination = raw as Record<string, unknown>;
    const page = Number(pagination.page);
    const perPage = Number(pagination.per_page ?? pagination.perPage);
    const maxPage = pagination.max_page ?? pagination.maxPage;
    const totalItems = pagination.total_items ?? pagination.totalItems;

    if (!Number.isFinite(page) || !Number.isFinite(perPage)) {
      return undefined;
    }

    return {
      page,
      perPage,
      maxPage: Number.isFinite(Number(maxPage)) ? Number(maxPage) : undefined,
      totalItems: Number.isFinite(Number(totalItems)) ? Number(totalItems) : undefined,
    } satisfies PaginationInfo;
  }

  private normalizePaginationFromMeta(meta: unknown): PaginationInfo | undefined {
    if (!meta || typeof meta !== 'object') return undefined;
    const metaRecord = meta as Record<string, unknown>;
    const page = Number(metaRecord.page);
    const perPage = Number(metaRecord.per_page ?? metaRecord.perPage);
    const maxPage = metaRecord.max_page ?? metaRecord.maxPage;
    const totalItems = metaRecord.total_items ?? metaRecord.totalItems;

    if (!Number.isFinite(page) || !Number.isFinite(perPage)) {
      return undefined;
    }

    return {
      page,
      perPage,
      maxPage: Number.isFinite(Number(maxPage)) ? Number(maxPage) : undefined,
      totalItems: Number.isFinite(Number(totalItems)) ? Number(totalItems) : undefined,
    } satisfies PaginationInfo;
  }

  private clampPerPage(value?: number): number {
    if (!value || !Number.isFinite(value)) return 10;
    return Math.min(Math.max(Math.floor(value), 1), 50);
  }
}
