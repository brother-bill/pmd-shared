// The pmd-shared group root: what its libraries read from their workspace
// root. Inside singularity that is the superproject's config; once the group
// moves to its own repository (epic 74), this file is that repository's own.
// No package.json here: the group root is not a workspace package.
export { default } from '../../eslint.config.mjs';
