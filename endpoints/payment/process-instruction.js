const { createHandler } = require('@app-core/server');
const { appLogger } = require('@app-core/logger');
const processInstructionService = require('@app/services/payment/process-instruction');

module.exports = createHandler({
  path: '/process-instruction',
  method: 'post',
  middlewares: [],
  async onResponseEnd(rc, rs) {
    appLogger.info({ requestContext: rc, response: rs }, 'process-instruction-request-completed');
  },
  async handler(rc, helpers) {
    const payload = rc.body;

    const response = await processInstructionService(payload);
    return {
      status: helpers.http_statuses.HTTP_200_OK,
      data: response,
    };
  },
});
