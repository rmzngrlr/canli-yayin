async function test() {
  // 1. Register a test user
  let res = await fetch('http://localhost:3005/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'synctest', password: 'password', securityQuestion: 'q', securityAnswer: 'a' })
  });
  console.log('Register:', await res.text());

  // 2. Login
  res = await fetch('http://localhost:3005/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'synctest', password: 'password' })
  });
  const loginData = await res.json();
  console.log('Login:', loginData);
  const token = loginData.token;

  // 3. Post streams
  res = await fetch('http://localhost:3005/api/auth/streams', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify({ streams: [{ id: '123', name: 'Test', type: 'youtube', url: '...' }] })
  });
  console.log('Post Streams:', await res.text());

  // 4. Get streams
  res = await fetch('http://localhost:3005/api/auth/streams', {
    headers: { 'Authorization': `Bearer ${token}` }
  });
  console.log('Get Streams:', await res.text());
}
test();
