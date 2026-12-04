# ARC — runners à la demande

[État réel DEV](../gke/CLOUD-DNS-VALIDATION.md) · [Commandes natives](../gke/MIGRATION.md)

## Configuration

Charts officiels GitHub 0.15.0. Trois releases sont conservées : arc,
le scale set et arc-metrics. Aucun workflow CI/CD n'est modifié.

| Élément | Placement | Requests CPU / RAM | Limites CPU / RAM |
| --- | --- | --- | --- |
| Controller | workload=system | 25m / 64Mi | 500m / 256Mi |
| Listener | workload=system | 10m / 32Mi | 500m / 256Mi |
| Runner | workload=worker et pool github-runners | 500m / 512Mi | 1 / 1Gi |

minRunners=0 et maxRunners=3. Seuls les runners tolèrent workload=worker:NoSchedule.
L'image ghcr.io/actions/actions-runner:2.338.2 et les requests/limites de stockage
éphémère 2Gi/6Gi préservent le correctif des builds de l'équipe.

| Environnement | Release / label GitHub | Backend |
| --- | --- | --- |
| DEV | masterpoulet-dev-gke | masterpoulet_bucket, runners/dev |
| PROD | masterpoulet-prod-gke | masterpoulet_prod_bucket, runners/prod |

Namespace controller : arc-systems ; service account : arc-controller.
Namespace runners : arc-runners. Le Secret existant arc-rw (clé github_token)
reste externe à Terraform : seule sa référence est utilisée. Pour un futur
cluster neuf, le namespace runners et ce Secret doivent exister avant ce stack.
Leur contenu n'est jamais lu ni enregistré dans le state par ce module.

Les endpoints controller/listener restent sur 8080, avec les deux PodMonitoring.
La collecte approuvée de 60s conserve toutes les métriques et divise par deux
le nombre de scrapes par rapport à 30s. Managed Prometheus et kube-state-metrics
restent gérés par GKE. Aucun dashboard ni log n'est supprimé.

## DNS et cycle de vie Terraform

Le provider hashicorp-oss/kubectl 0.1.14 est verrouillé. Il applique uniquement
spec.replicas sur les deux Deployments GKE et la clé linear du ConfigMap ;
il n'adopte pas leurs templates. delete.skip=true conserve les objets et
la clé lors d'un terraform destroy. Le bloc removed transfère l'ancienne
ressource de données ConfigMap sans aucune suppression distante.
Cette protection remplace le blocage prevent_destroy par la conservation réelle
é la destruction du stack. Aucun script, import manuel ou override requis.

retire_kube_dns=true exige cloud_dns_nodes_verified=true : vérifier les nœuds
et la résolution avant de renseigner ces valeurs dans le tfvars concerné.
DEV les a validées et persistées. PROD conserve les valeurs de migration prudentes.
Pour revenir à kube-dns, restaurer d'abord les replicas via Terraform et leur
politique enregistrée, puis migrer les nœuds ; voir la procédure GKE.

## État de validation

DEV : controller et listener prêts sur Small, ARC 0–3 appliqué, aucun runner
au repos. DNS interne et GitHub/GHCR/HTTPS validés sur les deux pools après
arrêt du DNS historique. Les tests GitHub précédents (36s, deux jobs 37s)
et le scale-down 2→1 ne sont pas relancés. La nouvelle borne 3 n'a pas été
éprouvée par trois jobs simultanés.

Workers : min=1/max=3, pas de scale-to-zero validé. La capacité de rollout
bloque la qualification Small ; ne pas masquer ce blocage en réduisant les
requests GKE ou en déclarant la capacité vérifiée. PROD n'est pas déployé.
