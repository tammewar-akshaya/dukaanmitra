// Root entrypoint fallback in case Render runs from repository root instead of server/.
import { startServer } from './server/index.js';

startServer();
