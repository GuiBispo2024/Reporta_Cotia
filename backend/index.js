const app = require('./app');
const { sequelize } = require('./models/rel');
const { startAnalyticsWorker } = require('./analytics/worker');
const { registerGracefulShutdown } = require('./utils/gracefulShutdown');
const port = process.env.PORT || 8081;

async function startServer() {
  try {
    await sequelize.authenticate();
    console.log('Banco conectado.');

    const analyticsWorker = startAnalyticsWorker();
    const server = app.listen(port, () => {
      console.log(`Servidor rodando na porta ${port}`);
      console.log(`Swagger disponível em http://localhost:${port}/api-docs`);
    });
    registerGracefulShutdown({ server, analyticsWorker, sequelize });
  } catch (err) {
    console.error(JSON.stringify({ component: 'api', errorCode: 'START_FAILED' }));
    process.exit(1);
  }
}

startServer();
