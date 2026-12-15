import { BigQuery } from '@google-cloud/bigquery';
import type {
	BaseExternalAccountClient,
	ExternalAccountClientOptions,
} from 'google-auth-library';
import { ExternalAccountClient } from 'google-auth-library';
import type { BanditTestConfig } from '../lib/models';
import {
	buildTestSpecificQuery,
	buildTotalComponentViewsQuery,
} from './build-query';
import type { VariantQueryRow } from './parse-result';
import {
	parseTotalComponentViewsResult,
	parseVariantQueryRows,
} from './parse-result';

// stage is hardcoded to PROD as we don't have sufficient data for page views in the CODE tables to run the query successfully
const bigqueryStage = 'PROD';

export const buildAuthClient = (
	clientConfig: string,
): Promise<BaseExternalAccountClient> =>
	new Promise((resolve, reject) => {
		const parsedConfig = JSON.parse(
			clientConfig,
		) as ExternalAccountClientOptions;
		const authClient = ExternalAccountClient.fromJSON(parsedConfig);
		if (!authClient) {
			reject(Error('Failed to create Google Auth Client'));
			return;
		}
		resolve(authClient);
	});

export interface BigQueryResult {
	testName: string;
	channel: string;
	rows: VariantQueryRow[];
}

export const getTotalComponentViewsForChannels = async (
	authClient: BaseExternalAccountClient,
	channels: string[],
	stage: 'CODE' | 'PROD',
	start: Date,
	end: Date,
): Promise<number> => {
	const bigquery = new BigQuery({
		projectId: `datatech-platform-${stage.toLowerCase()}`,
		authClient,
	});

	const startTimestamp = start.toISOString().replace('T', ' ');
	const endTimestamp = end.toISOString().replace('T', ' ');
	const query = buildTotalComponentViewsQuery(
		channels,
		bigqueryStage,
		start,
		startTimestamp,
		endTimestamp,
	);
	const rows = await bigquery.query({ query });
	const result = parseTotalComponentViewsResult(rows);

	return result.total_views;
};

export const getDataForBanditTest = async (
	authClient: BaseExternalAccountClient,
	stage: 'CODE' | 'PROD',
	test: BanditTestConfig,
	start: Date,
	end: Date,
	pricingCaseStatement: string,
): Promise<BigQueryResult> => {
	const bigquery = new BigQuery({
		projectId: `datatech-platform-${stage.toLowerCase()}`,
		authClient,
	});

	const testName = test.name;
	const channel = test.channel;

	const query = buildTestSpecificQuery(
		test,
		bigqueryStage,
		start,
		end,
		pricingCaseStatement,
	);
	console.log('Running test specific query: ', query);
	const bigQueryRows = await bigquery.query({ query, params: { testName } });
	const rows = parseVariantQueryRows(bigQueryRows);

	return { testName, channel, rows };
};
