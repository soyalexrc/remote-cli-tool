const { Command } = require('commander');
const chalk = require('chalk');
const inquirer = require('inquirer');
const Deploy = require('../src/deploy');
const Branding = require('../src/branding');

const program = new Command();

program
    .name('iis-deploy')
    .description('IIS Deployment CLI Tool')
    .version('1.0.0');

program
    .command('deploy')
    .description('Deploy application to IIS')
    .option('-e, --env <environment>', 'target environment (staging|production)', 'staging')
    .option('-s, --site <site>', 'IIS site name (overrides config)')
    .option('--dry-run', 'simulate deployment without making changes')
    .option('--skip-health', 'skip health check after deployment')
    .option('-y, --yes', 'skip confirmation prompts')
    .action(async (options) => {
        try {
            // Show branding
            Branding.showWelcome();

            // Confirmation for production
            if (options.env === 'production' && !options.yes) {
                const { confirm } = await inquirer.prompt([{
                    type: 'confirm',
                    name: 'confirm',
                    message: '⚠️  You are about to deploy to PRODUCTION. Continue?',
                    default: false
                }]);

                if (!confirm) {
                    console.log(chalk.yellow('Deployment cancelled.'));
                    process.exit(0);
                }
            }

            // Run deployment
            const deployer = new Deploy(options);
            await deployer.run();

            Branding.showSuccess();

        } catch (error) {
            console.error(chalk.red('\n❌ Deployment failed:'));
            console.error(chalk.red(error.message));
            process.exit(1);
        }
    });

program
    .command('rollback')
    .description('Rollback to previous deployment')
    .option('-e, --env <environment>', 'target environment', 'staging')
    .action(async (options) => {
        // Implementation for rollback command
        console.log(chalk.yellow(`Rolling back ${options.env} environment...`));
    });

program
    .command('status')
    .description('Check deployment status')
    .option('-e, --env <environment>', 'target environment', 'staging')
    .action(async (options) => {
        // Implementation for status check
        console.log(chalk.blue(`Checking status of ${options.env} environment...`));
    });

program
    .command('config')
    .description('Show current configuration')
    .action(() => {
        const config = require('../config/default.json');
        console.log(chalk.blue('Current Configuration:'));
        console.log(JSON.stringify(config, null, 2));
    });

// Global error handler
process.on('unhandledRejection', (reason, promise) => {
    console.error(chalk.red('Unhandled Rejection at:', promise, 'reason:', reason));
    process.exit(1);
});

program.parse();
