import { putMetric } from '../lib/aws/cloudwatch';
import {
	getDataForBanditTest,
	getTotalComponentViewsForChannels,
} from './bigquery';
import type * as Dynamo from './dynamo';
import { write } from './dynamo';
import { putBanditTestMetrics, run } from './query-lambda';

jest.mock('../lib/aws/cloudwatch', () => ({
	putMetric: jest.fn().mockResolvedValue(undefined),
}));

describe('putBanditTestMetrics', () => {
	it('should send metrics for bandit tests', async () => {
		const mockPutMetric = putMetric as jest.Mock;
		mockPutMetric.mockClear();

		const testsData = [
			{
				testName: 'Test1',
				channel: 'Epic',
				rows: [
					{
						test_name: 'Test1',
						variant_name: 'Variant1',
						views: 100,
						sum_av_gbp: 10,
						sum_av_gbp_per_view: 0.1,
						acquisitions: 5,
					},
				],
			},
		];

		await putBanditTestMetrics(testsData);

		expect(mockPutMetric).toHaveBeenCalledTimes(2);
		expect(mockPutMetric).toHaveBeenCalledWith('TotalBanditTests', 1);
		expect(mockPutMetric).toHaveBeenCalledWith('TestsWithVariantData', 1);
	});
});

jest.mock('./ssm', () => ({ getSSMParam: jest.fn().mockResolvedValue('{}') }));
jest.mock('./bigquery');
jest.mock('./dynamo', () => ({
	...jest.requireActual<typeof Dynamo>('./dynamo'),
	write: jest.fn(),
}));
jest.mock('../lib/product-catalog', () => ({
	createProductCatalogService: () => ({ fetchCatalog: jest.fn() }),
	buildPricingCaseStatement: () => 'amount',
}));

describe('hourly sampling', () => {
	const query = jest.mocked(getDataForBanditTest);
	const test = (name: string, channel = 'Epic') => ({
		name,
		channel,
		methodologies: [{ name: 'Roulette' as const }],
	});
	const timestamp = '2026-01-01T10:00:00Z';

	beforeEach(() => {
		jest.clearAllMocks();
		jest.replaceProperty(process, 'env', { ...process.env, STAGE: 'CODE' });
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		query.mockImplementation((_, __, { name, channel }) =>
			Promise.resolve({
				testName: name,
				channel,
				rows: [],
			}),
		);
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('queries only valid distinct names and writes their exact keys', async () => {
		const limit = 'é'.repeat(1021) + 'a';
		const override = " x' OR TRUE -- ";
		await run({
			timestamp,
			tests: [
				test(''),
				test('  '),
				test(42 as unknown as string),
				test(limit + 'a'),
				{
					...test('fallback'),
					methodologies: [
						{ name: 'Roulette', testName: ' ' },
						{
							name: 'EpsilonGreedyBandit',
							epsilon: 0.1,
							testName: override,
						},
					],
				},
				test(limit),
				test(limit),
			],
		});
		expect(query.mock.calls.map((call) => call[2].name)).toEqual([
			override,
			limit,
		]);
		expect(
			jest
				.mocked(write)
				.mock.calls[0][0].map(
					(request) => request.PutRequest.Item.testName,
				),
		).toEqual(['Epic_' + override, 'Epic_' + limit]);
	});

	it('writes a successful empty sample when another query fails', async () => {
		query.mockRejectedValueOnce(new Error('query failed'));
		await run({
			timestamp,
			tests: [test('broken', 'Banner1'), test('valid')],
		});
		expect(console.error).toHaveBeenCalled();
		expect(write).toHaveBeenCalledWith(
			[
				{
					PutRequest: {
						Item: {
							testName: 'Epic_valid',
							variants: [],
							timestamp: '2026-01-01 08:00:00.000Z',
						},
					},
				},
			],
			'CODE',
			expect.anything(),
		);
		expect(
			jest.mocked(getTotalComponentViewsForChannels).mock.calls[0][1],
		).toEqual(['Epic']);
		expect(putMetric).toHaveBeenCalledWith('TotalBanditTests', 1);
	});

	it('reports a complete query outage without writing or checking views', async () => {
		query.mockRejectedValueOnce(new Error('query failed'));
		await expect(
			run({ timestamp, tests: [test('broken')] }),
		).rejects.toThrow();
		expect(write).not.toHaveBeenCalled();
		expect(getTotalComponentViewsForChannels).not.toHaveBeenCalled();
	});
});
