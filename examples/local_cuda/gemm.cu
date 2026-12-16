#include <ATen/cuda/CUDAContext.h>
#include <torch/extension.h>

__global__ void gemm_kernel(
    const float* a, const float* b, float* out,
    int64_t m, int64_t n, int64_t k) {
  int64_t col = blockIdx.x * blockDim.x + threadIdx.x;
  int64_t row = blockIdx.y * blockDim.y + threadIdx.y;
  if (row >= m || col >= n) {
    return;
  }
  float total = 0.0f;
  for (int64_t index = 0; index < k; ++index) {
    total += a[row * k + index] * b[index * n + col];
  }
  out[row * n + col] = total;
}

torch::Tensor gemm_entry(torch::Tensor a, torch::Tensor b) {
  TORCH_CHECK(a.is_cuda() && b.is_cuda(), "inputs must be CUDA tensors");
  TORCH_CHECK(a.scalar_type() == torch::kFloat32 && b.scalar_type() == torch::kFloat32,
              "example gemm supports fp32 only");
  TORCH_CHECK(a.dim() == 2 && b.dim() == 2 && a.size(1) == b.size(0),
              "expected 2-D matrices with matching inner dimension");
  auto a_contiguous = a.contiguous();
  auto b_contiguous = b.contiguous();
  auto out = torch::empty({a_contiguous.size(0), b_contiguous.size(1)},
                          a_contiguous.options());
  dim3 threads(16, 16);
  dim3 blocks(
      static_cast<unsigned int>((out.size(1) + threads.x - 1) / threads.x),
      static_cast<unsigned int>((out.size(0) + threads.y - 1) / threads.y));
  auto stream = at::cuda::getCurrentCUDAStream();
  gemm_kernel<<<blocks, threads, 0, stream>>>(
      a_contiguous.data_ptr<float>(), b_contiguous.data_ptr<float>(),
      out.data_ptr<float>(), a_contiguous.size(0), b_contiguous.size(1),
      a_contiguous.size(1));
  return out;
}
