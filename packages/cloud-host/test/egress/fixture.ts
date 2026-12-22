import type { ContainerEngine } from '../../src/container/engine.js';
import { ContainerEgressCoordinator } from '../../src/egress/coordinator.js';

export function testEgressCoordinator(
  engine: ContainerEngine,
  controlPlaneUrl = 'http://cp.example.com:3000',
  resolve: (literal: string) => Promise<string[]> = async () => ['198.51.100.40'],
): ContainerEgressCoordinator {
  return new ContainerEgressCoordinator({
    engine,
    controlPlaneUrl,
    resolveHostLiteral: resolve,
  });
}
