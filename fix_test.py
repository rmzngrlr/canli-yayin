import asyncio
from playwright.async_api import async_playwright

async def run():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={'width': 1000, 'height': 1200})
        page = await context.new_page()

        async def handle_route(route):
            request = route.request
            if "api.codetabs.com" in request.url:
                await route.fulfill(status=200, body="mock")
            elif "/api/auth/streams" in request.url:
                if request.method == "GET":
                    await route.fulfill(status=200, json=[
                        {"id": "test1", "name": "Stream 1", "url": "https://www.youtube.com/watch?v=test1", "type": "youtube", "isPinned": False},
                        {"id": "test2", "name": "Stream 2", "url": "https://www.youtube.com/watch?v=test2", "type": "youtube", "isPinned": False},
                        {"id": "test3", "name": "Stream 3", "url": "https://www.youtube.com/watch?v=test3", "type": "youtube", "isPinned": False}
                    ])
                else:
                    await route.fulfill(status=200, json={"success": True})
            elif "/api/auth/check" in request.url:
                await route.fulfill(status=200, json={"success": True, "user": {"id": 1, "username": "mock_user"}})
            else:
                await route.continue_()

        await page.route("**/*", handle_route)

        import subprocess
        vite_process = subprocess.Popen(["npm", "run", "dev"])
        await asyncio.sleep(3)

        await page.goto("http://localhost:3001/")
        await page.evaluate("""() => {
            localStorage.setItem('auth_token', 'mock_token');
            localStorage.setItem('auth_username', 'mock_user');
        }""")

        await page.goto("http://localhost:3001/")
        await asyncio.sleep(2)

        # Output the html to see what is missing
        print(await page.content())

        await browser.close()
        vite_process.terminate()

asyncio.run(run())
