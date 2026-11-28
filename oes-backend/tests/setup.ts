// Tests never read the developer's .env. Each test builds its configuration explicitly.
process.env.TZ = 'UTC';
