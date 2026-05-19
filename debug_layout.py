import asyncio
from playwright.async_api import async_playwright

async def run():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={'width': 800, 'height': 1200})
        page = await context.new_page()

        await page.route("**/api/auth/streams", lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            json=[
                {"id": "test1", "name": "Stream 1", "url": "https://www.youtube.com/watch?v=test1", "type": "youtube"},
                {"id": "test2", "name": "Stream 2", "url": "https://www.youtube.com/watch?v=test2", "type": "youtube"},
                {"id": "test3", "name": "Stream 3", "url": "https://www.youtube.com/watch?v=test3", "type": "youtube"}
            ]
        ))

        await page.route("**/api/auth/check", lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            json={"success": True, "user": {"id": 1, "username": "mock_user"}}
        ))

        await page.goto("http://localhost:3001")
        await page.evaluate("""() => {
            localStorage.setItem('token', 'mock_token');
            localStorage.setItem('auth_token', 'mock_token');
            localStorage.setItem('auth_username', 'mock_user');
        }""")
        await page.reload(wait_until="networkidle")

        await page.screenshot(path="debug_screen4.png")
        print("Taking debug screenshot to debug_screen4.png")
        print(await page.content())
        await browser.close()

asyncio.run(run())
