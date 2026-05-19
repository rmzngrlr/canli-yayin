import asyncio
from playwright.async_api import async_playwright
import time

async def run():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={'width': 800, 'height': 1200})
        page = await context.new_page()

        # Provide a fully local mocked response to the frontend proxy request or API requests
        await page.route("**/api/auth/check", lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            json={"success": True, "user": {"id": 1, "username": "mock_user"}}
        ))

        await page.route("**/api/auth/streams", lambda route: route.fulfill(
            status=200,
            content_type="application/json",
            json=[
                {"id": "test1", "name": "Stream 1", "url": "https://www.youtube.com/watch?v=test1", "type": "youtube"},
                {"id": "test2", "name": "Stream 2", "url": "https://www.youtube.com/watch?v=test2", "type": "youtube"},
                {"id": "test3", "name": "Stream 3", "url": "https://www.youtube.com/watch?v=test3", "type": "youtube"}
            ]
        ))

        # intercept everything to the backend port and redirect to our mock
        async def handle_route(route):
            request = route.request
            if "/api/auth/streams" in request.url:
                await route.fulfill(status=200, json=[
                    {"id": "test1", "name": "Stream 1", "url": "https://www.youtube.com/watch?v=test1", "type": "youtube"},
                    {"id": "test2", "name": "Stream 2", "url": "https://www.youtube.com/watch?v=test2", "type": "youtube"},
                    {"id": "test3", "name": "Stream 3", "url": "https://www.youtube.com/watch?v=test3", "type": "youtube"}
                ])
            elif "/api/auth/check" in request.url:
                await route.fulfill(status=200, json={"success": True, "user": {"id": 1, "username": "mock_user"}})
            else:
                await route.continue_()

        await page.route("**/*", handle_route)

        # Start Vite dev server in background using python
        import subprocess
        vite_process = subprocess.Popen(["npm", "run", "dev"])
        await asyncio.sleep(3)

        # Set localStorage using script block before navigation to ensure it's there
        await page.goto("http://localhost:3001/")
        await page.evaluate("""() => {
            localStorage.setItem('auth_token', 'mock_token');
            localStorage.setItem('auth_username', 'mock_user');
        }""")

        # Navigate to main page
        await page.goto("http://localhost:3001/")
        await asyncio.sleep(2)

        # Wait for the main UI
        try:
            print("Taking screenshot of initial state...")
            await page.screenshot(path="initial_state.png")

            print("Waiting for video cells...")
            await page.wait_for_selector(".video-cell", timeout=5000)

            print("Hovering and clicking focus button...")
            cells = await page.query_selector_all(".video-cell")

            await cells[0].hover()
            await page.click(".video-cell >> nth=0 >> .focus-toggle-btn")

            await page.wait_for_selector(".portrait-focus-mode-parent")
            print("Portrait focus mode activated.")

            # Wait a tick for CSS to apply
            await page.wait_for_timeout(1000)

            small_cells = await page.query_selector_all(".scrollable-grid-container .video-cell")
            print(f"Found {len(small_cells)} small cells")

            for idx, cell in enumerate(small_cells):
                box = await cell.bounding_box()
                print(f"Cell {idx} bounding box: width={box['width']}, height={box['height']}")
                ratio = box['width'] / box['height'] if box['height'] > 0 else 0
                print(f"Cell {idx} ratio: {ratio:.3f} (expected ~1.777 for 16:9)")

        except Exception as e:
            print(f"Error: {e}")

        await browser.close()
        vite_process.terminate()

asyncio.run(run())
