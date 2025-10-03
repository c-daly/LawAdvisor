import { config } from 'dotenv';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  OpenStatesClient,
  OpenStatesError,
  type OpenStatesBillResult,
} from '../../src/clients/openStatesClient.js';

config();

const apiKey = process.env.OPENSTATES_API_KEY;
let baselineBills: OpenStatesBillResult[] = [];
let connectivityReady = false;

if (!apiKey) {
  console.warn('OPENSTATES_API_KEY is not set. Skipping live connectivity test.');
} else {
  const handshakeClient = new OpenStatesClient(apiKey);
  const oneWeekAgo = new Date(Date.now() - 1000 * 60 * 60 * 24 * 7)
    .toISOString()
    .split('T')[0];

  try {
    const { results } = await handshakeClient.getBills({
      jurisdiction: 'California',
      classification: ['bill'],
      updatedSince: oneWeekAgo,
      perPage: 5,
    });
    baselineBills = results;
    connectivityReady = results.length > 0;
  } catch (error) {
    if (error instanceof OpenStatesError) {
      if (error.status === 401) {
  console.warn('Provided OpenStates API key was rejected (401). Skipping live connectivity test.');
      } else if (error.status === 429) {
        console.warn(
          'Hit OpenStates API rate limit during handshake. The live connectivity test will be skipped.'
        );
      } else {
        console.warn(`OpenStates handshake failed with status ${error.status}. Test will be skipped.`);
      }
    } else {
      throw error;
    }
  }
}

const describeConnectivity = connectivityReady ? describe : describe.skip;

describeConnectivity('OpenStates API /bills connectivity', () => {
  it('fetches recent bills for a jurisdiction with classification filter', () => {
    expect(baselineBills.length).toBeGreaterThan(0);
    expect(baselineBills[0]).toMatchObject({
      id: expect.any(String),
      identifier: expect.any(String),
      title: expect.any(String),
    });
  });
});

describe('OpenStates API auth handling', () => {
  it('emits a helpful error when the request is unauthorized', async () => {
    const badClient = new OpenStatesClient('invalid-key');

    await expect(
      badClient.getBills({ jurisdiction: 'California', perPage: 1 })
    ).rejects.toMatchObject({
      name: 'OpenStatesError',
      status: 401,
    });
  });
});
