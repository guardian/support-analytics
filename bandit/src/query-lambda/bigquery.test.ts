import type { BaseExternalAccountClient } from 'google-auth-library';
import { getDataForBanditTest } from './bigquery';

const mockQuery = jest
	.fn<Promise<unknown>, [{ query: string }]>()
	.mockResolvedValue([[], {}]);
jest.mock('@google-cloud/bigquery', () => ({
	BigQuery: jest.fn(() => ({ query: mockQuery })),
}));

it.each([
	['Epic', 'ce.ab_test_name'],
	['SupportLandingPage', 'ab.ab_test_name'],
])('binds the name in both %s predicates', async (channel, viewColumn) => {
	mockQuery.mockClear();
	const fetchData = (name: string) =>
		getDataForBanditTest(
			{} as BaseExternalAccountClient,
			'CODE',
			{ channel, name },
			new Date('2026-01-01T00:00:00Z'),
			new Date('2026-01-01T01:00:00Z'),
			'amount',
		);

	const testName = "x' OR TRUE --";
	await fetchData('ordinary');
	await fetchData(testName);

	const { query } = mockQuery.mock.calls[0][0];
	expect(query).toContain('AND ab.name = @testName');
	expect(query).toContain(`AND ${viewColumn} = @testName`);
	expect(query).not.toContain('ordinary');
	expect(mockQuery).toHaveBeenNthCalledWith(2, {
		query,
		params: { testName },
	});
});
