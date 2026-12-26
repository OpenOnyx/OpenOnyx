import { run } from './evaluation-runner.mjs';

try {
  run(process.argv.slice(2), process.env);
} catch {
  console.error('Evaluation rejected or failed. Use synthetic-v1 on Linux without inherited evaluation settings.');
  process.exitCode = 1;
}
