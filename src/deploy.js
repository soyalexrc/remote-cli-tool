// src/deploy.js
const PowerShell = require('node-powershell');
const path = require('path');
const fs = require('fs-extra');
const chalk = require('chalk');
const axios = require('axios');

class Deploy {
    constructor(options) {
        this.options = options;
        this.config = require('../config.json');
        this.ps = new PowerShell({
            executionPolicy: 'Bypass',
            noProfile: true
        });
        this.serverConfig = this.config.environments[options.env];
    }

    async run() {
        console.log(chalk.blue('🚀 Starting deployment...'));

        try {
            // Step 1: Pre-flight checks
            await this.preflightChecks();

            // Step 2: Stop app pool
            await this.stopAppPool();

            // Step 3: Create versioned backup (currentVersion → previousVersion)
            await this.createVersionedBackup();

            // Step 4: Deploy files to currentVersion
            await this.deployToCurrentVersion();

            // Step 5: Start app pool
            await this.restartAppPool();

            // Step 6: Health check
            await this.healthCheck();

            console.log(chalk.green('✅ Deployment completed successfully!'));

        } catch (error) {
            console.error(chalk.red('❌ Deployment failed:', error.message));

            // Rollback: previousVersion → currentVersion
            await this.rollbackToPrevious();
            throw error;
        } finally {
            this.ps.dispose();
        }
    }

    async createVersionedBackup() {
        console.log(chalk.yellow('💾 Creating versioned backup...'));

        const siteName = this.serverConfig.site;
        const serverIP = this.serverConfig.server;

        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($siteName)
        
        Import-Module WebAdministration
        
        # Get IIS site root path
        $site = Get-Website -Name $siteName
        $siteRoot = $site.PhysicalPath
        
        $currentPath = Join-Path $siteRoot "currentVersion"
        $previousPath = Join-Path $siteRoot "previousVersion"
        
        # Remove old previousVersion if exists
        if (Test-Path $previousPath) {
          Remove-Item $previousPath -Recurse -Force
          Write-Host "Removed old previousVersion"
        }
        
        # Copy currentVersion → previousVersion
        if (Test-Path $currentPath) {
          Copy-Item $currentPath $previousPath -Recurse -Force
          Write-Host "Backup created: currentVersion → previousVersion"
        } else {
          Write-Host "No currentVersion found, creating fresh deployment"
        }
        
        Write-Host "Site root: $siteRoot"
      } -ArgumentList @('${siteName}')
    `;

        const result = await this.ps.addCommand(psCommand).invoke();
        console.log(chalk.green(`✓ ${result.toString().trim()}`));
    }

    async deployToCurrentVersion() {
        console.log(chalk.yellow('📁 Deploying to currentVersion...'));

        const siteName = this.serverConfig.site;
        const serverIP = this.serverConfig.server;

        // Get the site root path
        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($siteName)
        
        Import-Module WebAdministration
        $site = Get-Website -Name $siteName
        $siteRoot = $site.PhysicalPath
        $currentPath = Join-Path $siteRoot "currentVersion"
        
        # Ensure currentVersion directory exists
        if (!(Test-Path $currentPath)) {
          New-Item -ItemType Directory -Path $currentPath -Force
        }
        
        Write-Output $currentPath
      } -ArgumentList @('${siteName}')
    `;

        const currentVersionPath = (await this.ps.addCommand(psCommand).invoke()).toString().trim();

        // Convert to UNC path for network access
        const uncCurrentPath = currentVersionPath.replace(/^([A-Z]):/, `\\\\${serverIP}\\$1$`);

        console.log(chalk.cyan(`Deploying to: ${uncCurrentPath}`));

        // Deploy both .NET binaries and wwwroot content
        await this.deployDotNetFiles(uncCurrentPath);
        await this.deployWebFiles(uncCurrentPath);

        console.log(chalk.green('✓ Files deployed to currentVersion'));
    }

    async deployDotNetFiles(currentVersionPath) {
        console.log(chalk.gray('  📦 Deploying .NET binaries...'));

        const localDotNetPath = this.config.dotNetBuildPath || './bin/Release/net6.0/publish';

        if (await fs.pathExists(localDotNetPath)) {
            // Preserve important config files
            await this.preserveConfigFiles(currentVersionPath);

            // Copy .NET binaries (bin/, web.config, etc.)
            await fs.copy(localDotNetPath, currentVersionPath, {
                overwrite: true,
                filter: (src) => {
                    // Skip wwwroot during .NET deployment (handled separately)
                    return !src.includes('wwwroot');
                }
            });

            // Restore preserved config files
            await this.restoreConfigFiles(currentVersionPath);

            console.log(chalk.gray('  ✓ .NET binaries deployed'));
        } else {
            console.log(chalk.yellow(`  ⚠️ .NET build path not found: ${localDotNetPath}`));
        }
    }

    async deployWebFiles(currentVersionPath) {
        console.log(chalk.gray('  🌐 Deploying web assets...'));

        const localWebPath = this.config.buildPath || './dist';
        const wwwrootPath = path.join(currentVersionPath, 'wwwroot');

        if (await fs.pathExists(localWebPath)) {
            // Ensure wwwroot exists
            await fs.ensureDir(wwwrootPath);

            // Copy web assets to wwwroot
            await fs.copy(localWebPath, wwwrootPath, {
                overwrite: true
            });

            console.log(chalk.gray('  ✓ Web assets deployed to wwwroot'));
        } else {
            throw new Error(`Web build path not found: ${localWebPath}`);
        }
    }

    async preserveConfigFiles(sitePath) {
        const preserveFiles = this.config.preserveFiles || [];

        for (const file of preserveFiles) {
            const filePath = path.join(sitePath, file);
            const backupPath = `${filePath}.backup`;

            if (await fs.pathExists(filePath)) {
                await fs.copy(filePath, backupPath);
                console.log(chalk.gray(`    Preserved: ${file}`));
            }
        }
    }

    async restoreConfigFiles(sitePath) {
        const preserveFiles = this.config.preserveFiles || [];

        for (const file of preserveFiles) {
            const filePath = path.join(sitePath, file);
            const backupPath = `${filePath}.backup`;

            if (await fs.pathExists(backupPath)) {
                await fs.copy(backupPath, filePath);
                await fs.remove(backupPath);
                console.log(chalk.gray(`    Restored: ${file}`));
            }
        }
    }

    async rollbackToPrevious() {
        console.log(chalk.yellow('🔄 Rolling back to previousVersion...'));

        const siteName = this.serverConfig.site;
        const serverIP = this.serverConfig.server;

        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($siteName)
        
        Import-Module WebAdministration
        
        $site = Get-Website -Name $siteName
        $siteRoot = $site.PhysicalPath
        $currentPath = Join-Path $siteRoot "currentVersion"
        $previousPath = Join-Path $siteRoot "previousVersion"
        
        if (Test-Path $previousPath) {
          # Remove failed currentVersion
          if (Test-Path $currentPath) {
            Remove-Item $currentPath -Recurse -Force
          }
          
          # Copy previousVersion → currentVersion
          Copy-Item $previousPath $currentPath -Recurse -Force
          Write-Host "Rollback completed: previousVersion → currentVersion"
        } else {
          Write-Error "No previousVersion available for rollback"
        }
      } -ArgumentList @('${siteName}')
    `;

        try {
            await this.ps.addCommand(psCommand)
            const result = await this.ps.invoke();
            await this.restartAppPool();
            console.log(chalk.green('✓ Rollback completed'));
        } catch (error) {
            console.error(chalk.red('❌ Rollback failed:', error.message));
        }
    }

    async preflightChecks() {
        console.log(chalk.yellow('🔍 Checking prerequisites...'));

        await this.checkServerConnection();
        await this.verifyBuildArtifacts();
        await this.verifyIISSite();
    }

    async checkServerConnection() {
        const serverIP = this.serverConfig.server;

        const psCommand = `
      Test-NetConnection -ComputerName ${serverIP} -Port 5985 -InformationLevel Quiet
    `;

        try {
            await this.ps.addCommand(psCommand);
            const result = await this.ps.invoke();

            if (!result.toString().includes('True')) {
                throw new Error(`Cannot connect to server ${serverIP}. Check VPN connection.`);
            }

            console.log(chalk.green(`✓ Server ${serverIP} is reachable`));
        } catch (error) {
            throw new Error(`Connection failed: ${error.message}`);
        }
    }

    async verifyBuildArtifacts() {
        console.log(chalk.yellow('🔍 Checking build artifacts...'));

        const webBuildPath = this.config.buildPath || './dist';
        const dotNetBuildPath = this.config.dotNetBuildPath || './bin/Release/net6.0/publish';

        let foundPaths = [];
        let missingPaths = [];

        // Check web assets (JS/CSS/HTML)
        if (await fs.pathExists(webBuildPath)) {
            foundPaths.push(`✅ Web assets: ${webBuildPath}`);
        } else {
            missingPaths.push(`❌ Web assets: ${webBuildPath}`);
        }

        // Check .NET binaries
        if (await fs.pathExists(dotNetBuildPath)) {
            foundPaths.push(`✅ .NET binaries: ${dotNetBuildPath}`);
        } else {
            missingPaths.push(`❌ .NET binaries: ${dotNetBuildPath}`);
        }

        // Show results
        foundPaths.forEach(path => console.log(chalk.green(path)));
        missingPaths.forEach(path => console.log(chalk.red(path)));

        // Check for alternative common paths
        if (missingPaths.length > 0) {
            console.log(chalk.yellow('\n🔍 Checking alternative build paths...'));

            const alternativePaths = [
                './build',           // Create React App default
                './public',          // Static files
                './wwwroot',         // ASP.NET Core default
                './src/dist',        // Some build tools
                './client/dist',     // Full-stack apps
                './frontend/dist'    // Full-stack apps
            ];

            for (const altPath of alternativePaths) {
                if (await fs.pathExists(altPath)) {
                    console.log(chalk.cyan(`💡 Found alternative: ${altPath}`));
                }
            }

            console.log(chalk.yellow(`
                📋 To fix this:
                1. Update config.json with correct paths:
                   {
                     "buildPath": "./your-actual-web-build-path",
                     "dotNetBuildPath": "./your-actual-dotnet-publish-path"
                   }
                   
                2. Or build your project first:
                   npm run build
                   dotnet publish -c Release
                `));

            throw new Error('Build artifacts not found. Check paths in config.json or run build first.');
        }

        console.log(chalk.green('✓ All build artifacts found'));
    }

    async verifyIISSite() {
        const siteName = this.serverConfig.site;
        const serverIP = this.serverConfig.server;

        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($siteName)
        
        Import-Module WebAdministration
        $site = Get-Website -Name $siteName -ErrorAction SilentlyContinue
        
        if ($site) {
          Write-Output "Site found: $($site.Name) at $($site.PhysicalPath)"
        } else {
          Write-Error "Site not found: $siteName"
        }
      } -ArgumentList @('${siteName}')
    `;

        try {
            await this.ps.addCommand(psCommand);
            const result = await this.ps.invoke();
            console.log(chalk.green(`✓ IIS Site verified: ${siteName}`));
        } catch (error) {
            throw new Error(`IIS Site verification failed: ${error.message}`);
        }
    }

    async createBackup() {
        console.log(chalk.yellow('💾 Creating backup...'));

        const siteName = this.serverConfig.site;
        const serverIP = this.serverConfig.server;
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($siteName, $timestamp)
        
        Import-Module WebAdministration
        
        # Get IIS site physical path
        $site = Get-Website -Name $siteName
        $sourcePath = $site.PhysicalPath
        
        # Create backup directory
        $backupDir = Join-Path (Split-Path $sourcePath -Parent) "backups"
        if (!(Test-Path $backupDir)) {
          New-Item -ItemType Directory -Path $backupDir -Force
        }
        
        $backupPath = Join-Path $backupDir "$siteName-$timestamp"
        
        # Copy current version to backup
        Copy-Item -Path $sourcePath -Destination $backupPath -Recurse -Force
        
        Write-Output $backupPath
      } -ArgumentList @('${siteName}', '${timestamp}')
    `;

        await this.ps.addCommand(psCommand);
        const backupPath = await this.ps.invoke();
        this.backupPath = backupPath.toString().trim();

        console.log(chalk.green(`✓ Backup created at: ${this.backupPath}`));
        return this.backupPath;
    }

    async stopAppPool() {
        console.log(chalk.yellow('⏹️ Stopping Application Pool...'));

        const appPool = this.serverConfig.appPool;
        const serverIP = this.serverConfig.server;

        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($appPool)
        
        Import-Module WebAdministration
        
        # Stop the application pool
        if ((Get-WebAppPoolState -Name $appPool).Value -eq 'Started') {
          Stop-WebAppPool -Name $appPool
          
          # Wait for it to stop
          $timeout = 30
          $elapsed = 0
          do {
            Start-Sleep -Seconds 1
            $elapsed++
            $state = (Get-WebAppPoolState -Name $appPool).Value
          } while ($state -ne 'Stopped' -and $elapsed -lt $timeout)
          
          if ($state -eq 'Stopped') {
            Write-Output "Application Pool '$appPool' stopped successfully"
          } else {
            Write-Error "Timeout waiting for Application Pool '$appPool' to stop"
          }
        } else {
          Write-Output "Application Pool '$appPool' was already stopped"
        }
      } -ArgumentList @('${appPool}')
    `;

        await this.ps.addCommand(psCommand);
        const result = await this.ps.invoke();
        console.log(chalk.green(`✓ ${result.toString().trim()}`));
    }

    async restartAppPool() {
        console.log(chalk.yellow('🔄 Starting Application Pool...'));

        const appPool = this.serverConfig.appPool;
        const serverIP = this.serverConfig.server;

        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($appPool)
        
        Import-Module WebAdministration
        
        # Start the application pool
        Start-WebAppPool -Name $appPool
        
        # Wait for it to start
        $timeout = 30
        $elapsed = 0
        do {
          Start-Sleep -Seconds 1
          $elapsed++
          $state = (Get-WebAppPoolState -Name $appPool).Value
        } while ($state -ne 'Started' -and $elapsed -lt $timeout)
        
        if ($state -eq 'Started') {
          Write-Output "Application Pool '$appPool' started successfully"
        } else {
          Write-Error "Timeout waiting for Application Pool '$appPool' to start"
        }
      } -ArgumentList @('${appPool}')
    `;

        await this.ps.addCommand(psCommand);
        const result = await this.ps.invoke();
        console.log(chalk.green(`✓ ${result.toString().trim()}`));
    }

    async deployFiles() {
        console.log(chalk.yellow('📁 Deploying files...'));

        const siteName = this.serverConfig.site;
        const serverIP = this.serverConfig.server;
        const localBuildPath = this.config.buildPath;

        // Get site physical path from server
        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($siteName)
        
        Import-Module WebAdministration
        $site = Get-Website -Name $siteName
        Write-Output $site.PhysicalPath
      } -ArgumentList @('${siteName}')
    `;

        await this.ps.addCommand(psCommand);
        const sitePath = (await this.ps.invoke()).toString().trim();

        // Convert to UNC path for network access
        const uncPath = sitePath.replace(/^([A-Z]):/, `\\\\${serverIP}\\$1$`);

        console.log(chalk.cyan(`Copying from: ${localBuildPath}`));
        console.log(chalk.cyan(`Copying to: ${uncPath}`));

        try {
            // Preserve important files
            await this.preserveConfigFiles(uncPath);

            // Copy new files
            await fs.copy(localBuildPath, uncPath, {
                overwrite: true,
                filter: (src) => {
                    // Skip preserved files during copy
                    const skipFiles = this.config.preserveFiles || [];
                    return !skipFiles.some(file => src.includes(file));
                }
            });

            // Restore preserved files
            await this.restoreConfigFiles(uncPath);

            console.log(chalk.green('✓ Files deployed successfully'));

        } catch (error) {
            throw new Error(`File deployment failed: ${error.message}`);
        }
    }

    // async preserveConfigFiles(sitePath) {
    //     const preserveFiles = this.config.preserveFiles || [];
    //
    //     for (const file of preserveFiles) {
    //         const filePath = path.join(sitePath, file);
    //         const backupPath = `${filePath}.backup`;
    //
    //         if (await fs.pathExists(filePath)) {
    //             await fs.copy(filePath, backupPath);
    //             console.log(chalk.gray(`  Preserved: ${file}`));
    //         }
    //     }
    // }

    // async restoreConfigFiles(sitePath) {
    //     const preserveFiles = this.config.preserveFiles || [];
    //
    //     for (const file of preserveFiles) {
    //         const filePath = path.join(sitePath, file);
    //         const backupPath = `${filePath}.backup`;
    //
    //         if (await fs.pathExists(backupPath)) {
    //             await fs.copy(backupPath, filePath);
    //             await fs.remove(backupPath);
    //             console.log(chalk.gray(`  Restored: ${file}`));
    //         }
    //     }
    // }

    async healthCheck() {
        console.log(chalk.yellow('🏥 Performing health check...'));

        const healthCheckConfig = this.config.healthCheck;
        const baseUrl = this.serverConfig.url || healthCheckConfig.url;
        const timeout = healthCheckConfig.timeout || 30000;
        const maxRetries = 3;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                console.log(chalk.gray(`  Attempt ${attempt}/${maxRetries}...`));

                const response = await axios.get(baseUrl, {
                    timeout: timeout,
                    validateStatus: (status) => status >= 200 && status < 400
                });

                console.log(chalk.green(`✓ Health check passed (${response.status})`));
                return;

            } catch (error) {
                console.log(chalk.yellow(`  Attempt ${attempt} failed: ${error.message}`));

                if (attempt === maxRetries) {
                    throw new Error(`Health check failed after ${maxRetries} attempts`);
                }

                // Wait before retry
                await new Promise(resolve => setTimeout(resolve, 5000));
            }
        }
    }

    async rollback() {
        if (!this.backupPath) {
            console.log(chalk.red('No backup available for rollback'));
            return;
        }

        console.log(chalk.yellow('🔄 Rolling back to previous version...'));

        const siteName = this.serverConfig.site;
        const serverIP = this.serverConfig.server;

        const psCommand = `
      Invoke-Command -ComputerName ${serverIP} -ScriptBlock {
        param($siteName, $backupPath)
        
        Import-Module WebAdministration
        
        # Get current site path
        $site = Get-Website -Name $siteName
        $sitePath = $site.PhysicalPath
        
        # Stop app pool
        $appPool = $site.ApplicationPool
        Stop-WebAppPool -Name $appPool
        
        # Remove current files and restore from backup
        Remove-Item -Path $sitePath -Recurse -Force
        Copy-Item -Path $backupPath -Destination $sitePath -Recurse -Force
        
        # Start app pool
        Start-WebAppPool -Name $appPool
        
        Write-Output "Rollback completed successfully"
      } -ArgumentList @('${siteName}', '${this.backupPath}')
    `;

        await this.ps.addCommand(psCommand);
        await this.ps.invoke();
        console.log(chalk.green('✓ Rollback completed'));
    }
}

module.exports = Deploy;
