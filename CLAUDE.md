# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is an IIS deployment CLI tool for automating deployments to Windows IIS servers. It uses PowerShell remoting to execute commands on remote Windows servers and handles the full deployment lifecycle including backups, file copying, and application pool management.

## Architecture

The tool is built on Node.js with Commander.js for CLI handling and uses the following key components:

- **bin/iis-deploy.js**: Entry point CLI handler that defines available commands (deploy, rollback, status, config)
- **src/deploy.js**: Core deployment logic class that handles the full deployment pipeline:
  - Pre-flight checks (server connection, artifacts, IIS site verification)
  - Backup creation
  - Application pool management (stop/restart)
  - File deployment with config preservation
  - Health checks
  - Rollback on failure
- **config.json & config/default.json**: Environment configurations for staging/production servers

## Key Dependencies

- `node-powershell`: Executes PowerShell commands for Windows/IIS management
- `commander`: CLI framework
- `inquirer`: Interactive prompts (production deployment confirmation)
- `axios`: HTTP client for health checks
- `fs-extra`: Enhanced file system operations

## Commands

```bash
# Install dependencies
npm install

# Run the CLI tool
npm start
# or
node bin/iis-deploy

# Run tests (Jest configured but no test files present)
npm test

# Build standalone executables for Windows/Linux
npm run build

# Development mode (same as start)
npm run dev
```

## Deployment Commands

```bash
# Deploy to staging (default)
iis-deploy deploy --env staging

# Deploy to production with confirmation
iis-deploy deploy --env production

# Skip confirmation prompts
iis-deploy deploy --env production --yes

# Dry run simulation
iis-deploy deploy --env staging --dry-run

# Skip health check
iis-deploy deploy --env staging --skip-health

# View current configuration
iis-deploy config

# Check deployment status
iis-deploy status --env production

# Rollback deployment (placeholder implementation)
iis-deploy rollback --env staging
```

## Configuration

The tool uses two configuration files:
- `config.json`: Primary configuration (used by src/deploy.js)
- `config/default.json`: Extended configuration with health check settings

Key configuration fields:
- `environments`: Server details for staging/production
- `buildPath`: Local directory containing build artifacts to deploy
- `preserveFiles`: Files to preserve during deployment (web.config, appsettings.json, etc.)
- `healthCheck`: Post-deployment health check configuration

## Deployment Process

1. **Pre-flight checks**: Verifies server connectivity (port 5985), build artifacts existence, and IIS site configuration
2. **Backup creation**: Creates timestamped backup of current deployment
3. **Application pool stop**: Stops the IIS application pool gracefully
4. **File deployment**: Copies build artifacts to server via UNC path, preserving specified config files
5. **Application pool restart**: Starts the application pool
6. **Health check**: Validates deployment by hitting configured health endpoint
7. **Rollback on failure**: Automatically restores from backup if any step fails

## Important Notes

- Requires VPN connection to Windows servers
- PowerShell Remoting must be enabled on target servers (WinRM on port 5985)
- Uses UNC paths for file copying (converts local paths like C: to \\server\C$)
- Health checks retry up to 3 times with 5-second intervals
- Backup retention is configured but not implemented in cleanup logic