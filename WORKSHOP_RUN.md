# Workshop single-command entry point

Open Command Prompt at the repository root and use `workshop.bat`.

Start a version and the frontend:

```text
workshop.bat v0 up
workshop.bat v1 up
workshop.bat v2 up
workshop.bat v3 up
```

Run a controlled 500-RPS live demo with Docker stats in a second PowerShell window:

```text
workshop.bat v3 live-demo
```

Run a 1,000-VU, 60-second test:

```text
workshop.bat v3 load-1k
```

Inspect or stop the selected version:

```text
workshop.bat v3 status
workshop.bat v3 stop
```

The script automatically stops other workshop versions, starts the selected Compose project, points the frontend at the correct API URL, opens the frontend, and opens live Docker stats for load-test modes.
